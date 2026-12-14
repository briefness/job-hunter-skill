#!/usr/bin/env node
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  canonicalizeEmail,
  decodeHtmlEntities,
  DEFAULT_LEDGER_PATH,
  extractEmails,
  extractTelegrams,
  fetchSafe,
  ghApiJson,
  HARD_EXCLUDE_BODY_RE,
  IGNORED_EMAIL_RE,
  readLedgerSafe,
  runPool,
  stripHtml,
} from './shared.mjs';

const HIDDEN_DOC_URL_RE =
  /https?:\/\/[^\s"'<>)\]]*(?:feishu\.cn\/(?:docx|wiki|docs|sheets|base)|larksuite\.com\/(?:docx|wiki|docs)|notion\.site|yuque\.com|jobs\.feishu\.cn|app\.mokahr\.com|hire-r1\.mokahr\.com)[^\s"'<>)\]]*/gi;

const NON_PRODUCT_REPO_RE =
  /指南|教程|面试|刷题|awesome|handbook|guide|tutorial|roadmap|cheatsheet|notes|blog|resume|简历|rule|v2ray|clash|proxy|vpn|free-model|howtolivebetter|skills$/i;

const PRODUCT_DOMAIN_RE =
  /ai|agent|video|audio|canvas|editor|ide|studio|web3|wallet|pay|crypto|saas|cloud|dev|code|browser|design|mcp|workflow|llm/i;

async function collectCommunityCorpus() {
  const corpus = [];

  await Promise.all([
    (async () => {
      const cityJobHintRe = /招聘|诚聘|内推|招人|招前端|招全栈|hiring|社招|\bjd\b/i;
      for (const node of ['remote', 'jobs', 'hangzhou', 'shanghai']) {
        const r = await fetchSafe(`https://www.v2ex.com/api/topics/show.json?node_name=${node}`);
        if (!r.ok) continue;
        try {
          for (const t of JSON.parse(r.text)) {
            const title = String(t.title || '');
            const body = String(t.content || '');
            if (
              (node === 'hangzhou' || node === 'shanghai') &&
              !cityJobHintRe.test(`${title}\n${body}`)
            ) {
              continue;
            }
            corpus.push({
              source: `v2ex/${node}`,
              date: t.created ? new Date(t.created * 1000).toISOString().slice(0, 10) : '',
              author: t.member?.username || 'unknown',
              title,
              body,
              url: t.url || `https://www.v2ex.com/t/${t.id}`,
            });
          }
        } catch {}
      }
    })(),
    (async () => {
      for (let p = 1; p <= 4; p += 1) {
        const r = await fetchSafe(`https://svc.eleduck.com/api/v1/posts?category=5&page=${p}`);
        if (!r.ok) continue;
        try {
          const data = JSON.parse(r.text);
          for (const post of data?.posts || []) {
            if (post.reports_count > 0) continue;
            corpus.push({
              source: 'eleduck',
              date: (post.published_at || '').slice(0, 10),
              author: post.user?.nickname || 'unknown',
              title: String(post.title || ''),
              body: `${post.title || ''}\n${post.summary || ''}\n${post.raw_content || ''}`,
              url: `https://eleduck.com/posts/${post.id}`,
            });
          }
        } catch {}
      }
    })(),
    (async () => {
      const issues = await ghApiJson(
        'repos/rebase-network/who-is-hiring/issues?state=open&per_page=100'
      );
      for (const i of Array.isArray(issues) ? issues : []) {
        if (i.pull_request) continue;
        corpus.push({
          source: 'rebase/web3',
          date: (i.created_at || '').slice(0, 10),
          author: i.user?.login || 'unknown',
          title: String(i.title || ''),
          body: String(i.body || ''),
          url: i.html_url,
        });
      }
    })(),
    (async () => {
      const issues = await ghApiJson(
        'repos/OurTinTinLand/TinTin-Job-Board/issues?state=open&per_page=50'
      );
      for (const i of Array.isArray(issues) ? issues : []) {
        if (i.pull_request) continue;
        corpus.push({
          source: 'tintinland/web3',
          date: (i.created_at || '').slice(0, 10),
          author: i.user?.login || 'unknown',
          title: String(i.title || ''),
          body: String(i.body || ''),
          url: i.html_url,
        });
      }
    })(),
    (async () => {
      const search = await ghApiJson(
        'search/issues?q=repo:ruanyf/weekly+%E8%B0%81%E5%9C%A8%E6%8B%9B%E4%BA%BA+in:title&sort=created&order=desc&per_page=2'
      );
      for (const issue of (search?.items || []).slice(0, 2)) {
        const comments = await ghApiJson(
          `repos/ruanyf/weekly/issues/${issue.number}/comments?per_page=100`
        );
        for (const c of Array.isArray(comments) ? comments : []) {
          const body = String(c.body || '');
          const firstLine = body.split(/\r?\n/).find((l) => l.trim()) || issue.title;
          corpus.push({
            source: 'ruanyf/weekly',
            date: (c.created_at || '').slice(0, 10),
            author: c.user?.login || 'unknown',
            title: firstLine.replace(/^#+\s*/, '').slice(0, 90),
            body,
            url: c.html_url,
          });
        }
      }
    })(),
    (async () => {
      const tgChannels = [
        { channel: 'dejob_official', pages: 3 },
        { channel: 'DeJob_Global', pages: 1 },
        { channel: 'remote_cn', pages: 2 },
        { channel: 'cryptojobslist', pages: 1 },
        { channel: 'web3job', pages: 1 },
      ];
      for (const target of tgChannels) {
        let before = '';
        for (let p = 0; p < target.pages; p += 1) {
          const u = before
            ? `https://t.me/s/${target.channel}?before=${before}`
            : `https://t.me/s/${target.channel}`;
          const r = await fetchSafe(u, 9000);
          if (!r.ok) break;
          const blocks = r.text.split('tgme_widget_message_wrap').slice(1);
          const ids = [];
          for (const b of blocks) {
            const postM = b.match(/data-post="([^"]+\/(\d+))"/i);
            if (postM?.[2]) ids.push(Number(postM[2]));
            const dtM = b.match(/datetime="([^"]+)"/i);
            const txtM = b.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
            if (!txtM?.[1]) continue;
            const body = decodeHtmlEntities(
              txtM[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
            ).trim();
            const compM = body.match(/(?:🏡|Company|公司)[：:\s]*([^\n#]+)/i);
            const roleM = body.match(/(?:待招岗位|Position|Role)[：:\s]*([^\n]+)/i);
            corpus.push({
              source: `dejob/${target.channel.toLowerCase()}`,
              date: (dtM?.[1] || '').slice(0, 10),
              author: compM?.[1]?.trim() || target.channel,
              title: `${compM?.[1]?.trim() || target.channel} | ${roleM?.[1]?.trim() || body.slice(0, 40)}`,
              body,
              url: postM?.[1] ? `https://t.me/${postM[1]}` : u,
            });
          }
          if (!ids.length) break;
          before = String(Math.min(...ids));
        }
      }
    })(),
    (async () => {
      for (let p = 1; p <= 2; p += 1) {
        const r = await fetchSafe(`https://remote-china.com/jobs?page=${p}`, 9000);
        if (!r.ok) continue;
        const cards = r.text.split('<div class="job-item">').slice(1);
        for (const card of cards) {
          const hrefM = card.match(/href="(\/jobs\/(\d+))"/i);
          if (!hrefM?.[1]) continue;
          const titleM = card.match(/<h3 class="job-title">([\s\S]*?)<\/h3>/i);
          const timeM = card.match(/<time[^>]*datetime="([^"]+)"[^>]*>/i);
          const descM = card.match(/<p class="job-description">([\s\S]*?)<\/p>/i);
          const teamM = card.match(/<span class="job-team-name">([\s\S]*?)<\/span>/i);
          const jobTitle = stripHtml(titleM?.[1] || '');
          const company = stripHtml(teamM?.[1] || '') || '远程工作者';
          const summary = stripHtml(descM?.[1] || '');
          if (!jobTitle) continue;
          corpus.push({
            source: 'remote-china',
            date: (timeM?.[1] || '').slice(0, 10),
            author: company,
            title: `${company} | ${jobTitle}`,
            body: `${company}\n${jobTitle}\n${summary}`,
            url: `https://remote-china.com${hrefM[1]}`,
          });
        }
      }
    })(),
  ]);

  return corpus;
}

function runHiddenDocHunter(corpus) {
  const seenDoc = new Set();
  const hits = [];
  for (const post of corpus) {
    const full = `${post.title}\n${post.body}`;
    if (HARD_EXCLUDE_BODY_RE.test(full)) continue;
    const docUrls = [
      ...new Set(
        (full.match(HIDDEN_DOC_URL_RE) || []).map((u) => u.replace(/[.,;）)]+$/, ''))
      ),
    ];
    if (!docUrls.length) continue;
    if (
      !/前端|全栈|frontend|full.?stack|react|vue|typescript|flutter|electron|多岗|研发|技术/i.test(
        full
      )
    ) {
      continue;
    }

    const freshDocs = docUrls.filter((u) => !seenDoc.has(u.toLowerCase()));
    if (!freshDocs.length) continue;
    freshDocs.forEach((u) => seenDoc.add(u.toLowerCase()));

    hits.push({
      source: post.source,
      date: post.date,
      title: post.title.slice(0, 90),
      sourcePostUrl: post.url,
      hiddenDocs: freshDocs.slice(0, 3),
      emails: extractEmails(full).emails.slice(0, 3),
      telegrams: extractTelegrams(full).slice(0, 4),
    });
  }
  hits.sort((a, b) => b.date.localeCompare(a.date));

  const dorkShortcuts = [
    {
      label: '飞书公开文档（上海/杭州/远程 AI/Web3 前端）',
      googleUrl:
        'https://www.google.com/search?q=' +
        encodeURIComponent(
          'site:feishu.cn/docx "前端" ("远程" OR "上海" OR "杭州") ("AI" OR "Web3" OR "25K" OR "30K") 2026'
        ),
    },
    {
      label: 'Notion 公开招聘看板（前端/全栈 远程/上海/杭州）',
      googleUrl:
        'https://www.google.com/search?q=' +
        encodeURIComponent(
          'site:notion.site ("前端" OR "全栈") ("加入我们" OR "招聘") ("远程" OR "上海" OR "杭州") 2026'
        ),
    },
    {
      label: '语雀公开招聘页（上海/杭州/远程 前端）',
      googleUrl:
        'https://www.google.com/search?q=' +
        encodeURIComponent('site:yuque.com "前端" "招聘" ("上海" OR "杭州" OR "远程") 2026'),
    },
    {
      label: '雷军/顺为及大佬系早期潜力公司（上海/杭州/远程 前端/全栈）',
      googleUrl:
        'https://www.google.com/search?q=' +
        encodeURIComponent(
          '("顺为资本" OR "雷军" OR "奇绩创坛" OR "真格基金" OR "红杉") ("天使轮" OR "Pre-A" OR "A轮") ("前端" OR "全栈") ("上海" OR "杭州" OR "远程") ("招聘" OR "加入我们") 2026'
        ),
    },
  ];

  return { hits: hits.slice(0, 15), dorkShortcuts };
}

function runBoutiqueRecruiterMatrix(corpus, appliedEmails) {
  const map = new Map();
  const RECRUITER_RE =
    /猎头|headhunter|recruiter|talent|代招|内推|多岗|多家|头部交易所|Top\s*\d+|一线交易所|合规交易所|知名.*交易所|量化|Web3.*招聘|急招多个/i;

  for (const post of corpus) {
    const full = `${post.title}\n${post.body}`;
    if (HARD_EXCLUDE_BODY_RE.test(full)) continue;
    if (!RECRUITER_RE.test(full)) continue;
    if (
      !/前端|全栈|react|vue|flutter|typescript|frontend|full.?stack|工程师|研发|开发/i.test(full)
    ) {
      continue;
    }

    const emails = extractEmails(full).emails;
    const tgs = extractTelegrams(full);
    const primaryRaw = emails[0] || tgs[0];
    if (!primaryRaw) continue;

    const key = emails[0] ? canonicalizeEmail(emails[0]) : primaryRaw.toLowerCase();
    if (!map.has(key)) {
      map.set(key, {
        contactKey: primaryRaw,
        sources: new Set(),
        authors: new Set(),
        emails: new Set(),
        telegrams: new Set(),
        postCount: 0,
        latestDate: '',
        domains: new Set(),
        riskFlags: new Set(),
        sampleMandates: [],
      });
    }
    const entry = map.get(key);
    entry.sources.add(post.source);
    entry.authors.add(post.author);
    emails.forEach((e) => entry.emails.add(e));
    tgs.forEach((t) => entry.telegrams.add(t));
    entry.postCount += 1;
    if (post.date > entry.latestDate) entry.latestDate = post.date;

    if (/交易所|cex|dex|web3|钱包|量化|区块链|crypto/i.test(full)) entry.domains.add('Web3/交易所');
    if (/ai|agent|大模型|llm|多模态/i.test(full)) entry.domains.add('AI/Agent');
    if (/出海|远程|remote|usd|usdt/i.test(full)) entry.domains.add('远程/出海');
    if (/上海/i.test(full)) entry.domains.add('上海');
    if (/杭州/i.test(full)) entry.domains.add('杭州');
    if (/游戏策划|原画师|迪拜|菲|东南亚线下|博彩/i.test(full)) {
      entry.riskFlags.add('⚠️ 含高频游戏/海外岗位，投喂前先核实非灰产');
    }

    if (entry.sampleMandates.length < 3) {
      entry.sampleMandates.push({
        date: post.date,
        source: post.source,
        title: post.title.slice(0, 70),
        url: post.url,
      });
    }
  }

  return [...map.values()]
    .map((e) => {
      const emailList = [...e.emails];
      return {
        primaryContact: e.contactKey,
        emails: emailList,
        telegrams: [...e.telegrams].slice(0, 4),
        sources: [...e.sources],
        authors: [...e.authors].slice(0, 3),
        postCount: e.postCount,
        latestDate: e.latestDate,
        domains: [...e.domains],
        riskFlags: [...e.riskFlags],
        alreadyContacted: emailList.some((em) => appliedEmails.has(canonicalizeEmail(em))),
        sampleMandates: e.sampleMandates,
      };
    })
    .filter((e) => e.domains.length > 0)
    .sort((a, b) => {
      const riskDiff = a.riskFlags.length - b.riskFlags.length;
      if (riskDiff !== 0) return riskDiff;
      return b.latestDate.localeCompare(a.latestDate) || b.postCount - a.postCount;
    })
    .slice(0, 15);
}

async function runOverseasChineseStartups() {
  const since90 = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const [ghTsRes, ghAllRes, ycRes] = await Promise.all([
    ghApiJson(
      `search/repositories?q=${encodeURIComponent(
        `created:>${since90} stars:>200 language:TypeScript in:readme 简体中文`
      )}&sort=stars&order=desc&per_page=15`
    ),
    ghApiJson(
      `search/repositories?q=${encodeURIComponent(
        `created:>${since90} stars:>300 in:readme 简体中文`
      )}&sort=stars&order=desc&per_page=20`
    ),
    fetchSafe('https://yc-oss.github.io/api/companies/hiring.json', 10000),
  ]);

  const repoMap = new Map();
  for (const r of [...(ghTsRes?.items || []), ...(ghAllRes?.items || [])]) {
    if (!r?.full_name || repoMap.has(r.full_name)) continue;
    const homepage = String(r.homepage || '').trim();
    const desc = String(r.description || '');
    const combined = `${r.full_name} ${desc}`;
    if (NON_PRODUCT_REPO_RE.test(combined)) continue;
    if (!homepage || /github\.com|github\.io|gitee\.com/i.test(homepage)) continue;
    if (!PRODUCT_DOMAIN_RE.test(combined)) continue;
    repoMap.set(r.full_name, r);
  }

  const ghStartups = await runPool([...repoMap.values()].slice(0, 12), 4, async (repo) => {
    const ownerLogin = repo.owner?.login;
    const isOrg = repo.owner?.type === 'Organization';
    const [ownerInfo, siteRes] = await Promise.all([
      ownerLogin
        ? ghApiJson(isOrg ? `orgs/${ownerLogin}` : `users/${ownerLogin}`, { timeoutMs: 7000 })
        : null,
      fetchSafe(repo.homepage, 6000),
    ]);
    const siteEmails = siteRes.ok ? extractEmails(siteRes.text, { includeBase64: false }).emails : [];
    const ownerEmail =
      ownerInfo?.email && !IGNORED_EMAIL_RE.test(ownerInfo.email)
        ? ownerInfo.email.trim().toLowerCase()
        : '';
    const emails = [...new Set([ownerEmail, ...siteEmails].filter(Boolean))].slice(0, 4);
    const hasCareersLink = siteRes.ok && /\/(?:careers|jobs|join)/i.test(siteRes.text);
    return {
      source: 'github/bilingual-global',
      repo: repo.full_name,
      stars: repo.stargazers_count,
      language: repo.language || 'N/A',
      createdAt: (repo.created_at || '').slice(0, 10),
      homepage: repo.homepage,
      repoUrl: repo.html_url,
      description: String(repo.description || '').slice(0, 140),
      owner: ownerInfo?.name || ownerLogin || '',
      location: ownerInfo?.location || '',
      twitter: ownerInfo?.twitter_username ? `@${ownerInfo.twitter_username}` : '',
      emails,
      hasCareersLink,
    };
  });

  const ycAsiaRemote = [];
  if (ycRes.ok) {
    try {
      const list = JSON.parse(ycRes.text);
      for (const c of Array.isArray(list) ? list : []) {
        const batch = String(c.batch || '');
        if (!/24|25|26|2024|2025|2026/.test(batch)) continue;
        const size = Number(c.team_size || 0);
        if (size <= 0 || size > 60) continue;
        const loc = String(c.all_locations || '');
        if (!/singapore|hong kong|shanghai|hangzhou|beijing|shenzhen|china|taipei|asia/i.test(loc)) continue;
        const text = `${c.one_liner || ''} ${(c.tags || []).join(' ')}`;
        if (!PRODUCT_DOMAIN_RE.test(text)) continue;
        ycAsiaRemote.push({
          source: 'yc/asia-hiring',
          name: c.name,
          batch,
          teamSize: size,
          location: loc,
          website: c.website,
          oneLiner: c.one_liner,
        });
      }
    } catch {}
  }

  return {
    bilingualGlobalProducts: ghStartups.sort((a, b) => b.stars - a.stars),
    ycAsiaStartups: ycAsiaRemote.slice(0, 12),
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      ledger: { type: 'string', default: DEFAULT_LEDGER_PATH },
    },
  });

  const ledger = readLedgerSafe(path.resolve(values.ledger));
  const appliedEmails = new Set(
    ledger.records
      .filter((r) => r.contact?.includes('@'))
      .map((r) => canonicalizeEmail(r.contact))
  );

  const [corpus, overseasChinese] = await Promise.all([
    collectCommunityCorpus(),
    runOverseasChineseStartups(),
  ]);

  const hiddenDocs = runHiddenDocHunter(corpus);
  const boutiqueRecruiters = runBoutiqueRecruiterMatrix(corpus, appliedEmails);

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        scannedAt: new Date().toISOString(),
        stats: {
          communityPostsScanned: corpus.length,
          hiddenDocHits: hiddenDocs.hits.length,
          boutiqueRecruitersCount: boutiqueRecruiters.length,
          bilingualGlobalProductsCount: overseasChinese.bilingualGlobalProducts.length,
          ycAsiaStartupsCount: overseasChinese.ycAsiaStartups.length,
        },
        play2_hiddenDocs: hiddenDocs,
        play5_boutiqueRecruiters: boutiqueRecruiters,
        play6_overseasChineseStartups: overseasChinese,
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
