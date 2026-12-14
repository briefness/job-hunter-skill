#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { normalizeJobKey } from './ledger.mjs';
import {
  canonicalizeEmail,
  decodeHtmlEntities,
  DEFAULT_LEDGER_PATH,
  DEFAULT_TARGETS_PATH,
  extractEmails,
  extractNotableInvestors,
  fetchSafe,
  getShanghaiDate,
  ghApiJson,
  IGNORED_EMAIL_RE,
  INTERN_OR_CAMPUS_RE,
  isAllowedPortalLocation,
  isPotentialEarlyCompany,
  NON_DEV_TITLE_RE,
  parseFeishuHirePortal,
  PORTAL_FE_TITLE_RE,
  queryFeishuHireJobs,
  readLedgerSafe,
  recordHeartbeat,
  runPool,
  SPOKEN_ENGLISH_EXCLUDE_RE,
  stripHtml,
  withFileLock,
} from './shared.mjs';

function extractAtsAndPortals(html, baseUrl) {
  const portals = new Set();
  const atsBoards = [];
  const seenAts = new Set();

  const addAts = (type, slug, url, extra = {}) => {
    const key = `${type}:${slug.toLowerCase()}`;
    if (seenAts.has(key)) return;
    seenAts.add(key);
    atsBoards.push({ type, slug, url, ...extra });
  };

  for (const m of html.matchAll(/https?:\/\/(?:job-)?boards\.greenhouse\.io\/([a-zA-Z0-9_-]+)/gi)) {
    addAts('greenhouse', m[1], m[0]);
  }
  for (const m of html.matchAll(/https?:\/\/jobs\.ashbyhq\.com\/([a-zA-Z0-9_-]+)/gi)) {
    addAts('ashby', m[1], m[0]);
  }
  for (const m of html.matchAll(/https?:\/\/jobs\.lever\.co\/([a-zA-Z0-9_-]+)/gi)) {
    addAts('lever', m[1], m[0]);
  }

  const externalPortalPatterns = [
    /https?:\/\/[a-zA-Z0-9.-]+\.jobs\.feishu\.cn(?:\/[a-zA-Z0-9._~:/?#@!$&'*+,;=%-]*)?/gi,
    /https?:\/\/(?:app|hire-r1)\.mokahr\.com\/(?:social-recruitment|campus-recruitment|apply)\/[a-zA-Z0-9._~:/?#@!$&'*+,;=%-]*/gi,
    /https?:\/\/[a-zA-Z0-9.-]*notion\.site\/[a-zA-Z0-9._~:/?#@!$&'*+,;=%-]*(?:career|job|join|hiring)[a-zA-Z0-9._~:/?#@!$&'*+,;=%-]*/gi,
    /https?:\/\/wellfound\.com\/company\/[a-zA-Z0-9_-]+(?:\/jobs)?/gi,
    /https?:\/\/apply\.workable\.com\/[a-zA-Z0-9_-]+/gi,
    /https?:\/\/[a-zA-Z0-9_-]+\.bamboohr\.com\/careers/gi,
    /https?:\/\/jobs\.smartrecruiters\.com\/[a-zA-Z0-9_-]+/gi,
  ];
  for (const re of externalPortalPatterns) {
    for (const m of html.matchAll(re)) {
      const cleanUrl = m[0].replace(/[.,;\\]+$/, '');
      portals.add(cleanUrl);
      const feishu = parseFeishuHirePortal(cleanUrl);
      if (feishu) {
        addAts('feishu', `${feishu.host}/${feishu.portalPath}`, cleanUrl, feishu);
      }
    }
  }

  for (const m of html.matchAll(/href=["']([^"']*(?:career|jobs?|join-?us|hiring|recruit|招)[^"']*)["']/gi)) {
    const href = m[1];
    if (!href || href.startsWith('mailto:') || href.startsWith('javascript:') || href.startsWith('#')) {
      continue;
    }
    try {
      const resolved = new URL(href, baseUrl).href;
      if (!/\.(?:png|jpg|jpeg|svg|css|js|ico|pdf|webp)$/i.test(resolved)) {
        portals.add(resolved);
      }
    } catch {
      // ignore invalid URL
    }
  }

  return { atsBoards, portals: [...portals].slice(0, 6) };
}

async function queryAtsJobs(board) {
  let jobs = [];
  if (board.type === 'greenhouse') {
    const r = await fetchSafe(`https://boards-api.greenhouse.io/v1/boards/${board.slug}/jobs`, 10000);
    if (!r.ok) return [];
    try {
      const data = JSON.parse(r.text);
      jobs = (data?.jobs || []).map((j) => ({
        id: j.id,
        title: j.title || '',
        location: j.location?.name || '',
        url: j.absolute_url || '',
        publishedAt: (j.updated_at || '').slice(0, 10) || getShanghaiDate(),
        description: '',
        needsGreenhouseDetail: true,
      }));
    } catch {
      return [];
    }
  } else if (board.type === 'ashby') {
    const r = await fetchSafe(`https://api.ashbyhq.com/posting-api/job-board/${board.slug}`, 10000);
    if (!r.ok) return [];
    try {
      const data = JSON.parse(r.text);
      jobs = (data?.jobs || []).map((j) => ({
        title: j.title || '',
        location: j.location || (j.isRemote ? 'Remote' : ''),
        url: j.jobUrl || j.applyUrl || '',
        publishedAt: (j.publishedAt || '').slice(0, 10) || getShanghaiDate(),
        description: stripHtml(j.descriptionPlain || j.descriptionHtml || ''),
      }));
    } catch {
      return [];
    }
  } else if (board.type === 'lever') {
    const r = await fetchSafe(`https://api.lever.co/v0/postings/${board.slug}?mode=json`, 10000);
    if (!r.ok) return [];
    try {
      const data = JSON.parse(r.text);
      jobs = (Array.isArray(data) ? data : []).map((j) => ({
        title: j.text || '',
        location: j.categories?.location || j.workplaceType || '',
        url: j.hostedUrl || j.applyUrl || '',
        publishedAt: j.createdAt
          ? new Date(j.createdAt).toISOString().slice(0, 10)
          : getShanghaiDate(),
        description: stripHtml(
          [j.descriptionPlain, ...(j.lists || []).map((l) => `${l.text} ${l.content}`)].join(' ')
        ),
      }));
    } catch {
      return [];
    }
  } else if (board.type === 'feishu') {
    try {
      const res = await queryFeishuHireJobs({
        host: board.host,
        portalPath: board.portalPath,
      });
      jobs = res.jobs;
    } catch {
      return [];
    }
  }

  const preMatched = jobs
    .filter((j) => {
      if (!j.url || !j.title) return false;
      if (
        INTERN_OR_CAMPUS_RE.test(j.title) ||
        NON_DEV_TITLE_RE.test(j.title) ||
        !PORTAL_FE_TITLE_RE.test(j.title)
      ) {
        return false;
      }
      return isAllowedPortalLocation(j.location, { allowEmpty: board.type === 'feishu' });
    })
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, 10);

  const verified = await runPool(preMatched, 4, async (j) => {
    let description = j.description || '';
    if (j.needsGreenhouseDetail && j.id) {
      const detail = await fetchSafe(
        `https://boards-api.greenhouse.io/v1/boards/${board.slug}/jobs/${j.id}`,
        8000
      );
      if (detail.ok && detail.text) {
        try {
          description = stripHtml(JSON.parse(detail.text)?.content || '');
        } catch {
          // ignore malformed detail
        }
      }
    }
    if (SPOKEN_ENGLISH_EXCLUDE_RE.test(`${j.title} ${description}`)) return null;
    return {
      title: j.title,
      location: j.location || 'Remote / Unspecified',
      url: j.url,
      publishedAt: j.publishedAt,
      jobKey: normalizeJobKey(j.url),
    };
  });

  return verified.filter(Boolean);
}

async function probeCompanyWebsite(target) {
  const base = target.url.replace(/\/+$/, '');
  const candidatePaths = ['/careers', '/jobs', '/join'];
  const allHtml = [];
  const careerPagesHit = [];
  const allPortals = new Set();
  const atsMap = new Map();
  const emailsSet = new Set();

  for (const seedUrl of [target.url, target.careerUrl].filter(Boolean)) {
    const feishu = parseFeishuHirePortal(seedUrl);
    if (feishu) {
      const slug = `${feishu.host}/${feishu.portalPath}`;
      atsMap.set(`feishu:${slug}`, { type: 'feishu', slug, url: seedUrl, ...feishu });
      allPortals.add(seedUrl);
    }
  }

  const home = await fetchSafe(base, 5500);
  if (home.ok && home.text) {
    allHtml.push(home.text);
    const homeScan = extractAtsAndPortals(home.text, home.url || base);
    homeScan.atsBoards.forEach((b) => atsMap.set(`${b.type}:${b.slug.toLowerCase()}`, b));
    homeScan.portals.forEach((p) => allPortals.add(p));
    extractEmails(home.text, { includeBase64: false }).emails.forEach((e) => emailsSet.add(e));
  }

  const extraUrls = new Set();
  if (target.careerUrl) {
    extraUrls.add(target.careerUrl);
  }
  for (const p of allPortals) {
    if (extraUrls.size < 2 && !/greenhouse\.io|ashbyhq\.com|lever\.co/i.test(p)) {
      extraUrls.add(p);
    }
  }
  if (home.ok || home.status > 0) {
    for (const suffix of candidatePaths) {
      if (extraUrls.size < 3) extraUrls.add(`${base}${suffix}`);
    }
  }

  await Promise.all(
    [...extraUrls].map(async (u) => {
      const res = await fetchSafe(u, 5000);
      if (!res.ok || !res.text) return;
      const plain = stripHtml(res.text);
      if (plain.length < 80) return;
      if (/career|job|hiring|join|recruit|招聘|加入我们|热招/i.test(plain)) {
        careerPagesHit.push(res.url || u);
      }
      allHtml.push(res.text);
      const scan = extractAtsAndPortals(res.text, res.url || u);
      scan.atsBoards.forEach((b) => atsMap.set(`${b.type}:${b.slug.toLowerCase()}`, b));
      scan.portals.forEach((p) => allPortals.add(p));
      extractEmails(res.text, { includeBase64: false }).emails.forEach((e) => emailsSet.add(e));
    })
  );

  const atsBoards = [...atsMap.values()];
  const atsJobs = [];
  for (const board of atsBoards) {
    const matched = await queryAtsJobs(board);
    atsJobs.push(...matched.map((m) => ({ ...m, atsType: board.type, atsSlug: board.slug })));
  }

  const combinedText = stripHtml(allHtml.join('\n'));
  const mentionsFrontendHiring =
    atsJobs.length > 0 ||
    (/(?:招聘|hiring|open roles|positions|careers)/i.test(combinedText) &&
      PORTAL_FE_TITLE_RE.test(combinedText));

  return {
    name: target.name,
    chain: target.chain,
    stage: target.stage,
    location: target.location,
    url: target.url,
    matchHint: target.matchHint,
    reachable: home.ok || careerPagesHit.length > 0,
    careerPages: [...new Set(careerPagesHit)].slice(0, 3),
    externalPortals: [...allPortals]
      .filter((p) => /feishu|mokahr|notion|greenhouse|ashby|lever|wellfound|workable|bamboohr/i.test(p))
      .slice(0, 4),
    atsBoards,
    atsMatchedJobs: atsJobs.slice(0, 8),
    emails: [...emailsSet].slice(0, 4),
    mentionsFrontendHiring,
  };
}

const NON_COMPANY_HOSTS_RE =
  /(?:^|\.)(?:github\.com|github\.io|gitee\.com|x\.com|twitter\.com|bilibili\.com|zhihu\.com|weixin\.qq\.com|v2ex\.com|youtube\.com|youtu\.be|t\.me|reddit\.com|medium\.com|substack\.com|linkedin\.com|36kr\.com|news\.google\.com|juejin\.cn|csdn\.net)$/i;

function extractHostnameSafe(rawUrl) {
  try {
    return new URL(String(rawUrl || '').trim()).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

function extractCompanyCandidateFromTitle(title) {
  const cleaned = String(title || '')
    .replace(
      /\s*[-–—|｜]\s*(?:36Kr|投资界|智东西|财联社|硬氪|量子位|钛媒体|大河财立方|品牌方舟|亿邦动力|泰伯网|news\.qq\.com|www\.\S+).*$/i,
      ''
    )
    .trim();
  const quoted = cleaned.match(/「([^」]{2,20})」/);
  if (quoted?.[1]) return quoted[1].trim();
  const prefixM = cleaned.match(
    /^([A-Za-z0-9.\u4e00-\u9fa5\s·_-]{2,24}?)(?:完成|宣布完成|获|拿下|斩获|启动)/
  );
  if (prefixM?.[1]) {
    const candidate = prefixM[1].replace(/^(?:AI.*?公司|机器人公司|物理AI创企)\s*/i, '').trim();
    if (candidate.length >= 2 && candidate.length <= 24) return candidate;
  }
  return '';
}

async function fetchLiveFundingSignals(days = 14) {
  const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
  const whenDays = Math.min(30, Math.max(1, days));
  const fundingNews = [];
  const ycRecentHiring = [];
  const seenUrls = new Set();

  const FUNDING_TITLE_RE =
    /完成.*融资|获.*融资|宣布.*融资|斩获.*融资|领投|种子轮|天使轮|Pre-A|A\+?轮|B轮|战略融资|战略投资|raises?\s+\$[\d.]+[mkb]|lands?\s+\$[\d.]+[mkb]|seed round|series\s+[ab]\b/i;

  const rssSources = [
    {
      name: 'GNews/大佬VC早期融资',
      url: `https://news.google.com/rss/search?q=${encodeURIComponent(
        `("雷军" OR "顺为资本" OR "红杉中国" OR "奇绩创坛" OR "真格基金" OR "五源资本" OR "源码资本" OR "线性资本") ("天使轮" OR "Pre-A" OR "A轮") ("AI" OR "Agent" OR "机器人" OR "视频" OR "具身智能" OR "Web3") when:${whenDays}d`
      )}&hl=zh-CN&gl=CN&ceid=CN:zh-Hans`,
    },
    {
      name: 'GNews/沪杭早期AI融资',
      url: `https://news.google.com/rss/search?q=${encodeURIComponent(
        `("上海" OR "杭州") ("天使轮" OR "Pre-A" OR "A轮" OR "种子轮") ("AI" OR "Agent" OR "具身智能" OR "机器人" OR "音视频" OR "大模型" OR "Web3") when:${whenDays}d`
      )}&hl=zh-CN&gl=CN&ceid=CN:zh-Hans`,
    },
    {
      name: 'GNews/大厂上下游生态',
      url: `https://news.google.com/rss/search?q=${encodeURIComponent(
        `("字节" OR "阿里" OR "腾讯" OR "华为" OR "小米" OR "OpenAI" OR "Anthropic") ("生态" OR "前高管" OR "创业" OR "投资") ("天使轮" OR "Pre-A" OR "A轮") ("AI" OR "Agent") when:${whenDays}d`
      )}&hl=zh-CN&gl=CN&ceid=CN:zh-Hans`,
    },
    { name: 'QbitAI', url: 'https://www.qbitai.com/feed' },
    { name: 'TMTPost', url: 'https://www.tmtpost.com/rss.xml' },
    { name: 'TechCrunch', url: 'https://techcrunch.com/category/venture/feed/' },
    { name: 'PANews', url: 'https://www.panewslab.com/rss.xml' },
  ];

  await Promise.all([
    ...rssSources.map(async (src) => {
      const res = await fetchSafe(src.url, 9000);
      if (!res.ok) return;
      const items = res.text.match(/<item>[\s\S]*?<\/item>/g) || [];
      for (const raw of items) {
        const getTag = (t) => {
          const m = raw.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)<\\/${t}>`, 'i'));
          return m?.[1] ? decodeHtmlEntities(m[1]).trim() : '';
        };
        const title = getTag('title');
        const link = getTag('link');
        const pubDate = getTag('pubDate');
        const description = stripHtml(getTag('description')).slice(0, 320);
        const pubMs = Date.parse(pubDate);
        if (!Number.isNaN(pubMs) && pubMs < cutoffMs) continue;
        const fullText = `${title}\n${description}`;
        const notableInvestors = extractNotableInvestors(fullText);
        const investorFundingHit =
          notableInvestors.length > 0 && /融资|投资|领投|天使|Pre-A|A轮|B轮/i.test(fullText);
        if (!title || (!FUNDING_TITLE_RE.test(title) && !investorFundingHit)) continue;
        if (link && seenUrls.has(link)) continue;
        if (link) seenUrls.add(link);
        const isPotentialEarlyStage = isPotentialEarlyCompany(title, description);
        const companyCandidate = extractCompanyCandidateFromTitle(title);
        const mentionsShHz = /上海|杭州/i.test(fullText);
        fundingNews.push({
          source: src.name,
          publishedAt: Number.isNaN(pubMs)
            ? getShanghaiDate()
            : new Date(pubMs).toISOString().slice(0, 10),
          title,
          url: link,
          companyCandidate,
          mentionsShHz,
          notableInvestors,
          isPotentialEarlyStage,
          snippet: description.slice(0, 180),
        });
      }
    }),
    (async () => {
      const res = await fetchSafe('https://yc-oss.github.io/api/companies/hiring.json', 10000);
      if (!res.ok) return;
      try {
        const list = JSON.parse(res.text);
        const hits = (Array.isArray(list) ? list : []).filter((c) => {
          const batch = String(c.batch || '');
          const isRecent = /25|26|2025|2026/.test(batch);
          const size = Number(c.team_size || 0);
          const isSmall = size > 0 && size <= 60;
          const text = `${c.one_liner || ''} ${(c.tags || []).join(' ')} ${c.all_locations || ''}`;
          const isRelevant =
            /ai|agent|video|audio|developer|frontend|web3|crypto|fintech|canvas|browser/i.test(text);
          const isRemoteOrAsia = /remote|singapore|china|asia|hong kong|tokyo|global/i.test(
            `${c.all_locations || ''} ${c.one_liner || ''}`
          );
          return isRecent && isSmall && isRelevant && isRemoteOrAsia;
        });
        for (const c of hits.slice(0, 12)) {
          ycRecentHiring.push({
            name: c.name,
            batch: c.batch,
            teamSize: c.team_size,
            locations: c.all_locations,
            website: c.website,
            oneLiner: c.one_liner,
          });
        }
      } catch {
        // ignore JSON parse failure
      }
    })(),
  ]);

  fundingNews.sort((a, b) => {
    const score = (x) =>
      (x.notableInvestors.length > 0 && x.isPotentialEarlyStage ? 4 : 0) +
      (x.mentionsShHz && x.isPotentialEarlyStage ? 2 : 0) +
      (x.isPotentialEarlyStage ? 1 : 0);
    const diff = score(b) - score(a);
    if (diff !== 0) return diff;
    return b.publishedAt.localeCompare(a.publishedAt);
  });
  return {
    panewsFunding: fundingNews.slice(0, 35),
    notableInvestorEarlyFunding: fundingNews
      .filter((f) => f.notableInvestors.length > 0 && f.isPotentialEarlyStage)
      .slice(0, 15),
    fundingLeadsToResolve: fundingNews
      .filter((f) => f.isPotentialEarlyStage && (f.notableInvestors.length > 0 || f.mentionsShHz || f.companyCandidate))
      .slice(0, 15),
    ycRecentHiring,
  };
}

async function fetchGitHubRisingStars(days = 45) {
  const sinceDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const q = encodeURIComponent(
    `created:>${sinceDate} stars:>300 (agent OR canvas OR video OR editor OR web3 OR typescript)`
  );
  const data = await ghApiJson(`search/repositories?q=${q}&sort=stars&order=desc&per_page=10`);
  const repos = data?.items || [];
  return runPool(repos.slice(0, 8), 4, async (repo) => {
    const ownerLogin = repo.owner?.login;
    const ownerProfile = ownerLogin ? await ghApiJson(`users/${ownerLogin}`, { timeoutMs: 7000 }) : null;
    const homepage = repo.homepage?.trim() || ownerProfile?.blog?.trim() || '';
    let websiteEmails = [];
    if (homepage && /^https?:\/\//i.test(homepage)) {
      const site = await fetchSafe(homepage, 6000);
      if (site.ok && site.text) {
        websiteEmails = extractEmails(site.text, { includeBase64: false }).emails;
      }
    }
    const emails = [
      ...new Set(
        [ownerProfile?.email?.trim().toLowerCase(), ...websiteEmails].filter(
          (e) => e && !IGNORED_EMAIL_RE.test(e)
        )
      ),
    ];
    return {
      repo: repo.full_name,
      stars: repo.stargazers_count,
      language: repo.language || 'N/A',
      createdAt: (repo.created_at || '').slice(0, 10),
      description: (repo.description || '').slice(0, 140),
      url: repo.html_url,
      homepage,
      owner: {
        login: ownerLogin || '',
        name: ownerProfile?.name || '',
        company: ownerProfile?.company || '',
        location: ownerProfile?.location || '',
        twitter: ownerProfile?.twitter_username ? `@${ownerProfile.twitter_username}` : '',
      },
      emails,
    };
  });
}

async function fetchV2exCreateRadar() {
  const res = await fetchSafe('https://www.v2ex.com/api/topics/show.json?node_name=create', 9000);
  if (!res.ok) return [];
  try {
    const list = JSON.parse(res.text);
    if (!Array.isArray(list)) return [];
    return list
      .filter((t) => {
        const text = `${t.title || ''} ${t.content || ''}`;
        return (
          /ai|agent|llm|视频|剪辑|画布|canvas|web3|钱包|saas|出海|开源|electron|flutter|前端|工具|插件/i.test(
            text
          ) && Number(t.replies || 0) >= 2
        );
      })
      .slice(0, 8)
      .map((t) => {
        const content = String(t.content || '');
        const urls = [...new Set(content.match(/https?:\/\/[^\s"'<>)\]]+/g) || [])].slice(0, 3);
        const { emails } = extractEmails(content, { includeBase64: false });
        return {
          title: String(t.title || '').trim(),
          url: t.url || `https://www.v2ex.com/t/${t.id}`,
          author: t.member?.username || 'unknown',
          replies: Number(t.replies || 0),
          publishedAt: t.created
            ? new Date(t.created * 1000).toISOString().slice(0, 10)
            : getShanghaiDate(),
          productUrls: urls,
          emails: emails.slice(0, 4),
          snippet: content.replace(/\s+/g, ' ').trim().slice(0, 180),
        };
      });
  } catch {
    return [];
  }
}

const OPEN_SOURCE_PR_REPOS = [
  'langgenius/dify',
  'lobehub/lobe-chat',
  'toeverything/AFFiNE',
  'CherryHQ/cherry-studio',
  'OneKeyHQ/app-monorepo',
  'bytebase/bytebase',
];

async function fetchOpenSourcePrHooks() {
  const sinceDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const repoFilters = OPEN_SOURCE_PR_REPOS.map((r) => `repo:${r}`).join(' ');
  const q = encodeURIComponent(
    `is:issue is:open ${repoFilters} performance OR canvas OR electron OR memory OR lag created:>${sinceDate}`
  );
  const data = await ghApiJson(`search/issues?q=${q}&sort=comments&order=desc&per_page=10`);
  return (data?.items || []).slice(0, 8).map((i) => ({
    repo: i.repository_url.split('/repos/')[1],
    title: String(i.title || '').slice(0, 100),
    createdAt: (i.created_at || '').slice(0, 10),
    comments: Number(i.comments || 0),
    url: i.html_url,
  }));
}

async function main() {
  const { values } = parseArgs({
    options: {
      targets: { type: 'string', default: DEFAULT_TARGETS_PATH },
      ledger: { type: 'string', default: DEFAULT_LEDGER_PATH },
      'with-funding': { type: 'boolean', default: true },
      'funding-days': { type: 'string', default: '14' },
      'auto-grow': { type: 'boolean', default: false },
    },
  });

  const targetsPath = path.resolve(values.targets);
  const rawTargets = JSON.parse(fs.readFileSync(targetsPath, 'utf8'));
  const targets = Array.isArray(rawTargets?.targets) ? rawTargets.targets : [];
  const existingHosts = new Set(targets.map((t) => extractHostnameSafe(t.url)).filter(Boolean));
  const existingNames = new Set(targets.map((t) => String(t.name || '').trim().toLowerCase()));

  const ledger = readLedgerSafe(path.resolve(values.ledger));
  const appliedEmails = new Set(
    ledger.records
      .filter((r) => r.contact?.includes('@'))
      .map((r) => canonicalizeEmail(r.contact))
  );

  const [companyReports, fundingSignals, risingStars, v2exCreateRadar, prIcebreakers] =
    await Promise.all([
      runPool(targets, 4, probeCompanyWebsite),
      values['with-funding']
        ? fetchLiveFundingSignals(Math.max(1, Number.parseInt(values['funding-days'], 10) || 14))
        : Promise.resolve({
            panewsFunding: [],
            notableInvestorEarlyFunding: [],
            fundingLeadsToResolve: [],
            ycRecentHiring: [],
          }),
      fetchGitHubRisingStars(45),
      fetchV2exCreateRadar(),
      fetchOpenSourcePrHooks(),
    ]);

  // Stage 2: auto-probe websites of newly discovered startups from YC / GitHub / V2EX
  const discoveredMap = new Map();
  const enqueueDiscovered = (candidate) => {
    const host = extractHostnameSafe(candidate.url);
    if (!host || existingHosts.has(host) || discoveredMap.has(host)) return;
    if (NON_COMPANY_HOSTS_RE.test(host)) return;
    if (!isPotentialEarlyCompany(candidate.name, candidate.stage)) return;
    discoveredMap.set(host, candidate);
  };

  for (const c of fundingSignals.ycRecentHiring || []) {
    enqueueDiscovered({
      name: c.name,
      chain: '自动发现 · YC早期在招',
      stage: `${c.batch || 'YC'} (${c.teamSize || '?'}人)`,
      location: c.locations || 'Remote',
      url: c.website,
      matchHint: String(c.oneLiner || '').slice(0, 80),
    });
  }
  for (const r of risingStars || []) {
    if (!r.homepage || !/^https?:\/\//i.test(r.homepage)) continue;
    enqueueDiscovered({
      name: r.repo.split('/')[1] || r.repo,
      chain: '自动发现 · GitHub新星',
      stage: `${r.stars}★ (${r.createdAt})`,
      location: r.owner?.location || 'Remote / 出海',
      url: r.homepage,
      matchHint: r.description || r.repo,
    });
  }
  for (const v of v2exCreateRadar || []) {
    const siteUrl = (v.productUrls || []).find((u) => {
      const h = extractHostnameSafe(u);
      return h && !NON_COMPANY_HOSTS_RE.test(h);
    });
    if (!siteUrl) continue;
    enqueueDiscovered({
      name: v.title.slice(0, 32),
      chain: '自动发现 · V2EX创造',
      stage: `V2EX 热门项目 (${v.publishedAt})`,
      location: '国内 / 远程',
      url: siteUrl,
      matchHint: v.snippet.slice(0, 80),
    });
  }

  const discoveredCandidates = [...discoveredMap.values()].slice(0, 10);
  const discoveredReports = discoveredCandidates.length
    ? await runPool(discoveredCandidates, 4, probeCompanyWebsite)
    : [];

  const DIRECT_HIRE_EMAIL_RE =
    /^(?:jobs|careers|career|hr|talent|recruit|recruiting|join|joinus|hiring)@/i;

  const autoDiscoveredHiring = discoveredReports
    .map((r) => ({
      ...r,
      alreadyApplied: r.emails.some((e) => appliedEmails.has(canonicalizeEmail(e))),
    }))
    .filter(
      (r) =>
        r.atsMatchedJobs.length > 0 ||
        (r.mentionsFrontendHiring && (r.careerPages.length > 0 || r.externalPortals.length > 0)) ||
        r.emails.some((e) => DIRECT_HIRE_EMAIL_RE.test(e))
    );

  let autoGrownCount = 0;
  if (values['auto-grow'] && autoDiscoveredHiring.length > 0) {
    autoGrownCount = await withFileLock(targetsPath, async () => {
      const latestRaw = JSON.parse(fs.readFileSync(targetsPath, 'utf8'));
      const latestTargets = Array.isArray(latestRaw?.targets) ? latestRaw.targets : [];
      const lockHosts = new Set(latestTargets.map((t) => extractHostnameSafe(t.url)).filter(Boolean));
      const lockNames = new Set(latestTargets.map((t) => String(t.name || '').trim().toLowerCase()));
      const toAppend = [];
      for (const item of autoDiscoveredHiring) {
        const host = extractHostnameSafe(item.url);
        const nameKey = String(item.name || '').trim().toLowerCase();
        if (!host || lockHosts.has(host) || lockNames.has(nameKey)) continue;
        lockHosts.add(host);
        lockNames.add(nameKey);
        toAppend.push({
          name: item.name,
          chain: item.chain,
          stage: item.stage,
          location: item.location,
          url: item.url,
          ...(item.externalPortals[0] || item.careerPages[0]
            ? { careerUrl: item.externalPortals[0] || item.careerPages[0] }
            : {}),
          matchHint: item.matchHint,
        });
      }
      if (toAppend.length > 0) {
        latestRaw.updatedAt = getShanghaiDate();
        latestRaw.targets = [...latestTargets, ...toAppend];
        const tmpPath = `${targetsPath}.tmp-${process.pid}-${Date.now()}`;
        fs.writeFileSync(tmpPath, `${JSON.stringify(latestRaw, null, 2)}\n`, 'utf8');
        fs.renameSync(tmpPath, targetsPath);
      }
      return toAppend.length;
    });
  }

  const enriched = companyReports.map((r) => ({
    ...r,
    alreadyApplied: r.emails.some((e) => appliedEmails.has(canonicalizeEmail(e))),
  }));

  const reachableCount = enriched.filter((r) => r.reachable).length;
  const reachableRatePct = Math.round((reachableCount / Math.max(1, targets.length)) * 100);

  recordHeartbeat('ecosystem', {
    targetsTotal: targets.length,
    reachableCount,
    reachableRatePct,
    autoDiscoveredHiringCount: autoDiscoveredHiring.length,
  });

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        probedAt: new Date().toISOString(),
        stats: {
          targetsTotal: targets.length,
          reachableCount,
          reachableRatePct,
          withDirectEmailCount: enriched.filter((r) => r.emails.length > 0).length,
          withAtsFeJobsCount: enriched.filter((r) => r.atsMatchedJobs.length > 0).length,
          withCareerPortalCount: enriched.filter(
            (r) => r.externalPortals.length > 0 || r.careerPages.length > 0
          ).length,
          panewsFundingCount: fundingSignals.panewsFunding.length,
          notableInvestorEarlyFundingCount: fundingSignals.notableInvestorEarlyFunding.length,
          fundingLeadsToResolveCount: fundingSignals.fundingLeadsToResolve.length,
          ycHiringMatchesCount: fundingSignals.ycRecentHiring.length,
          risingStarsCount: risingStars.length,
          v2exCreateCount: v2exCreateRadar.length,
          prIcebreakersCount: prIcebreakers.length,
          discoveredProbedCount: discoveredReports.length,
          autoDiscoveredHiringCount: autoDiscoveredHiring.length,
          autoGrownCount,
        },
        fundingSignals,
        autoDiscoveredHiring,
        risingStars,
        v2exCreateRadar,
        prIcebreakers,
        companies: enriched,
      },
      null,
      2
    )}\n`
  );
}

main().catch((err) => {
  process.stdout.write(
    `${JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }, null, 2)}\n`
  );
  process.exitCode = 1;
});
