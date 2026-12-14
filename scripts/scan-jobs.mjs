#!/usr/bin/env node
import path from 'node:path';
import { parseArgs } from 'node:util';
import { normalizeJobKey } from './ledger.mjs';
import {
  canonicalizeEmail,
  decodeHtmlEntities,
  DEFAULT_LEDGER_PATH,
  extractContacts,
  extractNotableInvestors,
  FETCH_HEADERS,
  fetchJson,
  fetchText,
  getShanghaiDate,
  ghApiJson,
  HARD_EXCLUDE_BODY_RE,
  INTERN_OR_CAMPUS_RE,
  isAllowedPortalLocation,
  NON_DEV_TITLE_RE,
  PORTAL_FE_TITLE_RE,
  PORTAL_GEO_EXCLUDE_RE,
  PORTAL_GEO_INCLUDE_RE,
  queryFeishuHireJobs,
  readLedgerSafe,
  recordHeartbeat,
  runPool,
  SPOKEN_ENGLISH_EXCLUDE_RE,
  stripHtml,
} from './shared.mjs';

const ROLE_INCLUDE_RE =
  /前端|全栈|frontend|front-end|full.?stack|react|next\.?js|vue|typescript|electron|flutter|canvas|webgl|webav|设计工程师|design engineer/i;
const HARD_EXCLUDE_TITLE_RE =
  /用户举报|钓鱼贴|涉游戏灰产|警示|已招到|已关闭|求职|找工作|实习生|实习|数据录入|兼职|外包零活|招人吗|求助|请问|推荐/i;

const ATS_WATCHLIST = [
  // 国内 AI / 具身智能 / 3D / 顶级 VC 生态飞书招聘门户（26）
  { type: 'feishu', host: 'vrfi1sk8a0.jobs.feishu.cn', portalPath: 'index', name: 'MiniMax (稀宇科技)' },
  { type: 'feishu', host: 'nwd4iy9rd2s.jobs.feishu.cn', portalPath: 'index', name: '千寻智能 (Spirit AI)' },
  { type: 'feishu', host: 'tarsrobot.jobs.feishu.cn', portalPath: 'index', name: 'TARS Robot (线性资本系)' },
  { type: 'feishu', host: 'shengshu.jobs.feishu.cn', portalPath: 'index', name: 'Vidu (生数科技)' },
  { type: 'feishu', host: '01ai.jobs.feishu.cn', portalPath: 'index', name: '零一万物 (01.AI)' },
  { type: 'feishu', host: 'hongshan.jobs.feishu.cn', portalPath: '815299', name: '红杉中国 AI 生态池' },
  { type: 'feishu', host: 'zhenfund.jobs.feishu.cn', portalPath: '356542', name: '真格基金生态池' },
  { type: 'feishu', host: 'modelbest.jobs.feishu.cn', portalPath: 'career', name: '面壁智能 (ModelBest)' },
  { type: 'feishu', host: 'aisphere.jobs.feishu.cn', portalPath: 'join', name: '爱诗科技 (PixVerse)' },
  { type: 'feishu', host: 'infinigence.jobs.feishu.cn', portalPath: 'infinigence', name: '无问芯穹 (Infinigence AI)' },
  { type: 'feishu', host: 'a9ihi0un9c.jobs.feishu.cn', portalPath: 'fte', name: 'VAST (Tripo 3D · 杭州)' },
  { type: 'feishu', host: 'wcn7iq2vq1am.jobs.feishu.cn', portalPath: '863711', name: '上海苏度科技' },
  { type: 'feishu', host: 'agirobot.jobs.feishu.cn', portalPath: 'index', name: '智元机器人 (AGIBOT)' },
  { type: 'feishu', host: 'cq6qe6bvfr6.jobs.feishu.cn', portalPath: 'baichuanzhaopin', name: '百川智能' },
  { type: 'feishu', host: 'flexivrobotics.jobs.feishu.cn', portalPath: 'index', name: '非夕科技 (Flexiv)' },
  { type: 'feishu', host: 'gigaai0118.jobs.feishu.cn', portalPath: 'index', name: '极佳科技 (GigaAI)' },
  { type: 'feishu', host: 'x2-robot.jobs.feishu.cn', portalPath: 'index', name: '自变量机器人 (X-Square)' },
  { type: 'feishu', host: 'booster.jobs.feishu.cn', portalPath: 'index', name: '加速进化 (Booster)' },
  { type: 'feishu', host: 'chitu-ai.jobs.feishu.cn', portalPath: 'index', name: '清程极智' },
  { type: 'feishu', host: 'dx3a2bminsq.jobs.feishu.cn', portalPath: 'index', name: '众擎机器人' },
  { type: 'feishu', host: 'rokid-jungle.jobs.feishu.cn', portalPath: 'index', name: 'Rokid (杭州)' },
  { type: 'feishu', host: 'deeplang.jobs.feishu.cn', portalPath: 'index', name: '深言科技 (DeepLang)' },
  { type: 'feishu', host: 'qcraft.jobs.feishu.cn', portalPath: 'index', name: '轻舟智航 (QCraft)' },
  { type: 'feishu', host: 'starrocks.jobs.feishu.cn', portalPath: 'index', name: '镜舟科技 (StarRocks)' },
  { type: 'feishu', host: 'hypergryph.jobs.feishu.cn', portalPath: 'index', name: '鹰角网络' },
  { type: 'feishu', host: 'scnrtmmwx9sj.jobs.feishu.cn', portalPath: 'index', name: '德塔源创' },
  // Web3 / 交易所 / 钱包 / 基础设施（12）
  { type: 'greenhouse', slug: 'okx', name: 'OKX' },
  { type: 'greenhouse', slug: 'binance', name: 'Binance' },
  { type: 'greenhouse', slug: 'bybit', name: 'Bybit' },
  { type: 'greenhouse', slug: 'coinbase', name: 'Coinbase' },
  { type: 'greenhouse', slug: 'gemini', name: 'Gemini' },
  { type: 'greenhouse', slug: 'consensys', name: 'Consensys' },
  { type: 'greenhouse', slug: 'bitgo', name: 'BitGo' },
  { type: 'greenhouse', slug: 'fireblocks', name: 'Fireblocks' },
  { type: 'ashby', slug: 'phantom', name: 'Phantom' },
  { type: 'ashby', slug: 'turnkey', name: 'Turnkey' },
  { type: 'ashby', slug: 'mystenlabs', name: 'Mysten Labs (Sui)' },
  { type: 'ashby', slug: 'uniswap', name: 'Uniswap' },
  { type: 'lever', slug: 'crypto', name: 'Crypto.com' },
  { type: 'lever', slug: 'gate', name: 'Gate.io' },
  { type: 'lever', slug: 'animocabrands', name: 'Animoca Brands' },
  { type: 'greenhouse', slug: 'ripple', name: 'Ripple' },
  { type: 'greenhouse', slug: 'pingcap', name: 'PingCAP' },
  // 出海 AI / 音视频 / 画布 / Agent / 开发者工具（32）
  { type: 'greenhouse', slug: 'heygen', name: 'HeyGen' },
  { type: 'greenhouse', slug: 'vercel', name: 'Vercel' },
  { type: 'greenhouse', slug: 'browserbaseinc', name: 'Browserbase' },
  { type: 'greenhouse', slug: 'gitlab', name: 'GitLab' },
  { type: 'greenhouse', slug: 'figma', name: 'Figma' },
  { type: 'greenhouse', slug: 'descript', name: 'Descript' },
  { type: 'greenhouse', slug: 'togetherai', name: 'Together AI' },
  { type: 'ashby', slug: 'linear', name: 'Linear' },
  { type: 'ashby', slug: 'elevenlabs', name: 'ElevenLabs' },
  { type: 'ashby', slug: 'supabase', name: 'Supabase' },
  { type: 'ashby', slug: 'n8n', name: 'n8n' },
  { type: 'ashby', slug: 'replit', name: 'Replit' },
  { type: 'ashby', slug: 'posthog', name: 'PostHog' },
  { type: 'ashby', slug: 'tldraw', name: 'tldraw' },
  { type: 'ashby', slug: 'resend', name: 'Resend' },
  { type: 'ashby', slug: 'mintlify', name: 'Mintlify' },
  { type: 'ashby', slug: 'e2b', name: 'E2B' },
  { type: 'ashby', slug: 'firecrawl', name: 'Firecrawl' },
  { type: 'ashby', slug: 'modal', name: 'Modal' },
  { type: 'ashby', slug: 'perplexity', name: 'Perplexity' },
  { type: 'ashby', slug: 'cohere', name: 'Cohere' },
  { type: 'ashby', slug: 'livekit', name: 'LiveKit' },
  { type: 'ashby', slug: 'triggerdev', name: 'Trigger.dev' },
  { type: 'ashby', slug: 'pika', name: 'Pika' },
  { type: 'ashby', slug: 'langchain', name: 'LangChain' },
  { type: 'ashby', slug: 'llamaindex', name: 'LlamaIndex' },
  { type: 'ashby', slug: 'vapi', name: 'Vapi' },
  { type: 'ashby', slug: 'clerk', name: 'Clerk' },
  { type: 'ashby', slug: 'inngest', name: 'Inngest' },
  { type: 'ashby', slug: 'neon', name: 'Neon' },
  { type: 'ashby', slug: 'zapier', name: 'Zapier' },
  { type: 'ashby', slug: 'notion', name: 'Notion' },
];

const PER_SOURCE_DETAIL_LIMIT = {
  eleduck: 15,
  rubychina: 10,
  learnblockchain: 12,
  remotechina: 12,
};

async function fetchEleduckDetail(postId) {
  const url = `https://svc.eleduck.com/api/v1/posts/${postId}`;
  try {
    const res = await fetch(url, {
      headers: FETCH_HEADERS,
      signal: AbortSignal.timeout(8000),
    });
    const data = await res.json();
    if (!res.ok || data?.error || !data?.post) {
      return { hidden: true, reason: data?.message || data?.error || `HTTP ${res.status}` };
    }
    const post = data.post;
    if (post.closed || post.deleted || post.hide || Number(post.reports_count || 0) > 0) {
      return { hidden: true, reason: 'CLOSED_HIDDEN_OR_REPORTED' };
    }
    const rawContent = post.raw_content || post.content || '';
    return {
      hidden: false,
      content: String(rawContent).replace(/<[^>]+>/g, ' ').trim(),
    };
  } catch {
    return null;
  }
}

async function fetchRubyChinaDetail(topicId) {
  try {
    const data = await fetchJson(`https://ruby-china.org/api/v3/topics/${topicId}.json`, 8000);
    return typeof data?.topic?.body === 'string' ? data.topic.body.trim() : null;
  } catch {
    return null;
  }
}

async function fetchLearnBlockchainDetail(jobUrl) {
  try {
    const html = await fetchText(jobUrl, 9000);
    const mainM = html.match(/<main[\s\S]*?<\/main>|<article[\s\S]*?<\/article>/i);
    return stripHtml(mainM?.[0] || html);
  } catch {
    return null;
  }
}

async function fetchRemoteChinaDetail(jobUrl) {
  try {
    const html = await fetchText(jobUrl, 8500);
    const mainM = html.match(/<main[\s\S]*?<\/main>|<article[\s\S]*?<\/article>/i);
    return stripHtml(mainM?.[0] || html).slice(0, 3500);
  } catch {
    return null;
  }
}

async function scanV2ex(cutoffMs, warnings) {
  const nodes = ['remote', 'jobs', 'hangzhou', 'shanghai'];
  const collected = [];
  const seenIds = new Set();
  const cityJobHintRe = /招聘|诚聘|内推|招人|招前端|招全栈|hiring|社招|\bjd\b/i;

  const pushTopic = (node, topic) => {
    const id = String(topic?.id || '');
    if (!id || seenIds.has(id)) return;
    const title = String(topic.title || '').replace(/\s+/g, ' ').trim();
    const content = String(topic.content || '').trim();
    if ((node === 'hangzhou' || node === 'shanghai') && !cityJobHintRe.test(`${title}\n${content}`)) {
      return;
    }
    seenIds.add(id);
    const createdMs = Number(topic.created || 0) * 1000;
    if (createdMs < cutoffMs) return;
    const tagMap = { remote: '远程工作', jobs: '酷工作', hangzhou: 'V2EX杭州', shanghai: 'V2EX上海' };
    collected.push({
      source: `v2ex/${node}`,
      id,
      url: topic.url || `https://www.v2ex.com/t/${id}`,
      publishedAt: new Date(createdMs).toISOString().slice(0, 10),
      author: topic.member?.username || 'unknown',
      replies: Number(topic.replies || 0),
      tags: [tagMap[node] || node],
      title,
      content,
    });
  };

  for (const node of nodes) {
    try {
      const data = await fetchJson(`https://www.v2ex.com/api/topics/show.json?node_name=${node}`);
      if (!Array.isArray(data)) continue;
      for (const topic of data) {
        pushTopic(node, topic);
      }
    } catch (err) {
      warnings.push(`V2EX(${node}) 拉取失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // V2EX v1 node API hard-caps at 10 topics (~1.5 days for /go/jobs).
  // Supplement from public HTML pagination (/go/jobs p1-p2, /go/remote p1) for 4x coverage.
  const htmlPages = [
    { node: 'jobs', url: 'https://www.v2ex.com/go/jobs?p=1' },
    { node: 'jobs', url: 'https://www.v2ex.com/go/jobs?p=2' },
    { node: 'jobs', url: 'https://www.v2ex.com/go/jobs?p=3' },
    { node: 'remote', url: 'https://www.v2ex.com/go/remote?p=1' },
    { node: 'remote', url: 'https://www.v2ex.com/go/remote?p=2' },
  ];
  const extraTargets = [];
  const extraQueued = new Set();
  const titleHintRe = new RegExp(
    `${ROLE_INCLUDE_RE.source}|多岗|研发|工程师|招聘|诚聘|上海|杭州|远程|remote|web3|ai`,
    'i'
  );

  await Promise.all(
    htmlPages.map(async ({ node, url }) => {
      try {
        const html = await fetchText(url, 9000);
        const re = /<span class="item_title"><a href="\/t\/(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a><\/span>/gi;
        for (const m of html.matchAll(re)) {
          const id = m[1];
          const title = stripHtml(m[2]);
          if (seenIds.has(id) || extraQueued.has(id)) continue;
          if (HARD_EXCLUDE_TITLE_RE.test(title)) continue;
          if (NON_DEV_TITLE_RE.test(title) && !ROLE_INCLUDE_RE.test(title)) continue;
          if (!titleHintRe.test(title)) continue;
          extraQueued.add(id);
          extraTargets.push({ node, id, priority: ROLE_INCLUDE_RE.test(title) ? 1 : 0 });
        }
      } catch {
        // HTML pagination is best-effort supplemental coverage
      }
    })
  );

  extraTargets.sort((a, b) => b.priority - a.priority || Number(b.id) - Number(a.id));
  await runPool(extraTargets.slice(0, 24), 4, async ({ node, id }) => {
    try {
      const data = await fetchJson(`https://www.v2ex.com/api/topics/show.json?id=${id}`, 8000);
      const topic = Array.isArray(data) ? data[0] : data;
      if (topic?.id) pushTopic(node, topic);
    } catch {
      // ignore individual topic fetch failure
    }
  });

  return collected;
}

async function scanEleduck(pages, cutoffMs, warnings) {
  const collected = [];
  for (let page = 1; page <= pages; page += 1) {
    try {
      const data = await fetchJson(
        `https://svc.eleduck.com/api/v1/posts?category=5&page=${page}`
      );
      const posts = Array.isArray(data?.posts) ? data.posts : [];
      for (const post of posts) {
        if (post.closed || post.deleted || post.hide || post.status !== 'published') continue;
        const pubMs = Date.parse(post.published_at || '');
        if (!Number.isNaN(pubMs) && pubMs < cutoffMs) continue;
        const tags = Array.isArray(post.tags) ? post.tags.map((t) => t.name).filter(Boolean) : [];
        collected.push({
          source: 'eleduck',
          id: String(post.id),
          url: `https://eleduck.com/posts/${post.id}`,
          publishedAt: (post.published_at || '').slice(0, 10),
          author: post.user?.nickname || 'unknown',
          replies: Number(post.comments_count || 0),
          tags,
          title: String(post.title || '').replace(/\s+/g, ' ').trim(),
          content: String(post.summary || '').trim(),
          detailType: 'eleduck',
        });
      }
    } catch (err) {
      warnings.push(`电鸭(page=${page}) 拉取失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return collected;
}

async function scanRuanyfWeekly(cutoffMs, warnings) {
  const collected = [];
  try {
    const search = await ghApiJson(
      'search/issues?q=repo:ruanyf/weekly+%E8%B0%81%E5%9C%A8%E6%8B%9B%E4%BA%BA+in:title&sort=created&order=desc&per_page=2',
      { throwOnError: true }
    );
    const issues = (search?.items || []).filter((item) => /谁在招人/.test(item.title || ''));
    for (const issue of issues) {
      const comments = await ghApiJson(
        `repos/ruanyf/weekly/issues/${issue.number}/comments?per_page=100`,
        { throwOnError: true }
      );
      if (!Array.isArray(comments)) continue;
      for (const comment of comments) {
        const createdMs = Date.parse(comment.created_at || '');
        if (!Number.isNaN(createdMs) && createdMs < cutoffMs) continue;
        const body = String(comment.body || '').trim();
        if (body.length < 40) continue;
        const firstLine = body
          .split(/\r?\n/)
          .map((l) => l.replace(/^#+\s*/, '').trim())
          .find(Boolean);
        collected.push({
          source: 'ruanyf/weekly',
          id: String(comment.id),
          url: comment.html_url,
          publishedAt: (comment.created_at || '').slice(0, 10),
          author: comment.user?.login || 'unknown',
          replies: 0,
          tags: [issue.title],
          title: (firstLine || issue.title).slice(0, 90),
          content: body,
        });
      }
    }
  } catch (err) {
    warnings.push(`阮一峰周刊拉取失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  return collected;
}

async function scanGitHubIssueBoard(
  repo,
  sourceName,
  defaultTag,
  labelForError,
  cutoffMs,
  warnings
) {
  const collected = [];
  try {
    const issues = await ghApiJson(`repos/${repo}/issues?state=open&per_page=60`, {
      throwOnError: true,
    });
    if (!Array.isArray(issues)) return collected;
    for (const issue of issues) {
      if (issue.pull_request) continue;
      const createdMs = Date.parse(issue.created_at || '');
      if (!Number.isNaN(createdMs) && createdMs < cutoffMs) continue;
      const labels = Array.isArray(issue.labels)
        ? issue.labels.map((l) => l.name).filter(Boolean)
        : [];
      collected.push({
        source: sourceName,
        id: String(issue.number),
        url: issue.html_url,
        publishedAt: (issue.created_at || '').slice(0, 10),
        author: issue.user?.login || 'unknown',
        replies: Number(issue.comments || 0),
        tags: [defaultTag, ...labels],
        title: String(issue.title || '').replace(/\s+/g, ' ').trim(),
        content: String(issue.body || '').trim(),
      });
    }
  } catch (err) {
    warnings.push(`${labelForError} 拉取失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  return collected;
}

async function scanRubyChina(cutoffMs, warnings) {
  const collected = [];
  try {
    const data = await fetchJson('https://ruby-china.org/api/v3/topics.json?node_id=25&limit=20');
    const topics = Array.isArray(data?.topics) ? data.topics : [];
    for (const topic of topics) {
      if (topic.closed_at || topic.deleted) continue;
      const createdMs = Date.parse(topic.created_at || '');
      if (!Number.isNaN(createdMs) && createdMs < cutoffMs) continue;
      collected.push({
        source: 'ruby-china',
        id: String(topic.id),
        url: `https://ruby-china.org/topics/${topic.id}`,
        publishedAt: (topic.created_at || '').slice(0, 10),
        author: topic.user?.login || 'unknown',
        replies: Number(topic.replies_count || 0),
        tags: ['RubyChina招聘'],
        title: String(topic.title || '').replace(/\s+/g, ' ').trim(),
        content: String(topic.title || '').trim(),
        detailType: 'rubychina',
      });
    }
  } catch (err) {
    warnings.push(`RubyChina 拉取失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  return collected;
}

async function scanWeWorkRemotely(cutoffMs, warnings) {
  const collected = [];
  const seenLinks = new Set();
  const feeds = [
    {
      tag: 'WWR前端',
      url: 'https://weworkremotely.com/categories/remote-front-end-programming-jobs.rss',
    },
    {
      tag: 'WWR全栈',
      url: 'https://weworkremotely.com/categories/remote-full-stack-programming-jobs.rss',
    },
    {
      tag: 'WWR综合研发',
      url: 'https://weworkremotely.com/categories/remote-programming-jobs.rss',
    },
  ];
  for (const feed of feeds) {
    try {
      const xml = await fetchText(feed.url, 10000);
      const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
      for (const rawItem of items.slice(0, 35)) {
        const getTag = (tag) => {
          const m = rawItem.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
          return m?.[1] ? decodeHtmlEntities(m[1]).trim() : '';
        };
        const title = getTag('title');
        const link = getTag('link');
        if (!link || seenLinks.has(link)) continue;
        seenLinks.add(link);
        const region = getTag('region');
        const pubDate = getTag('pubDate');
        const description = stripHtml(getTag('description'));
        const pubMs = Date.parse(pubDate);
        if (!Number.isNaN(pubMs) && pubMs < cutoffMs) continue;
        if (
          region &&
          !PORTAL_GEO_INCLUDE_RE.test(region) &&
          PORTAL_GEO_EXCLUDE_RE.test(region)
        ) {
          continue;
        }
        collected.push({
          source: 'weworkremotely',
          id: link.split('/').filter(Boolean).pop() || title,
          url: link,
          publishedAt: Number.isNaN(pubMs)
            ? getShanghaiDate()
            : new Date(pubMs).toISOString().slice(0, 10),
          author: title.split(':')[0]?.trim() || 'wwr',
          replies: 0,
          tags: [feed.tag, region || 'Remote'].filter(Boolean),
          title,
          content: `${region ? `Region: ${region}\n` : ''}${description}`,
        });
      }
    } catch (err) {
      warnings.push(
        `WeWorkRemotely(${feed.tag}) 拉取失败: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
  return collected;
}

async function scanDeJobTelegram(cutoffMs, warnings) {
  const collected = [];
  const targets = [
    { channel: 'dejob_official', pages: 3, tag: 'DeJob中文' },
    { channel: 'DeJob_Global', pages: 1, tag: 'DeJobGlobal' },
    { channel: 'remote_cn', pages: 2, tag: '远程工作者TG' },
    { channel: 'cryptojobslist', pages: 1, tag: 'CryptoJobsList' },
    { channel: 'web3job', pages: 1, tag: 'Web3JobTG' },
  ];
  for (const target of targets) {
    let before = '';
    for (let page = 0; page < target.pages; page += 1) {
      const url = before
        ? `https://t.me/s/${target.channel}?before=${before}`
        : `https://t.me/s/${target.channel}`;
      try {
        const html = await fetchText(url, 10000);
        const blocks = html.split('tgme_widget_message_wrap').slice(1);
        if (!blocks.length) break;
        const pageIds = [];
        for (const block of blocks) {
          const postM = block.match(/data-post="([^"]+\/(\d+))"/i);
          const msgId = postM?.[2] ? Number(postM[2]) : null;
          if (msgId) pageIds.push(msgId);
          const dtM = block.match(/datetime="([^"]+)"/i);
          const publishedIso = dtM?.[1] || '';
          const publishedMs = Date.parse(publishedIso);
          if (!Number.isNaN(publishedMs) && publishedMs < cutoffMs) continue;
          const textM = block.match(
            /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i
          );
          if (!textM?.[1]) continue;
          const content = decodeHtmlEntities(
            textM[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
          ).trim();
          if (!content || content.length < 40) continue;
          const jobSignalRe =
            target.channel === 'remote_cn'
              ? /#招聘|#hiring|#远程|招聘|诚聘|待招岗位|岗位职责|Position|Responsibilities/i
              : target.channel === 'cryptojobslist' || target.channel === 'web3job'
                ? /\b(?:hiring|remote|engineer|developer|frontend|front-end|full.?stack|react|typescript|apply)\b/i
                : /#招聘|#hiring|待招岗位|岗位职责|Position|Responsibilities/i;
          if (!jobSignalRe.test(content)) {
            continue;
          }
          const companyM = content.match(/(?:🏡|Company|公司)[：:\s]*([^\n#]+)/i);
          const roleM = content.match(/(?:📚\s*待招岗位|Position|Role)[：:\s]*([^\n]+)/i);
          const salaryM = content.match(/(?:💰\s*薪酬福利|Salary)[：:\s]*([^\n]+)/i);
          const modeM = content.match(/(?:🛵\s*合作方式|Location|Work Type)[：:\s]*([^\n]+)/i);
          const company = companyM?.[1]?.trim() || target.channel;
          const role = (roleM?.[1] || content.split('\n')[0] || '').replace(/#/g, ' ').trim();
          const title = [company, role, salaryM?.[1]?.trim()]
            .filter(Boolean)
            .join(' | ')
            .slice(0, 140);
          const msgUrl = postM?.[1]
            ? `https://t.me/${postM[1]}`
            : `https://t.me/${target.channel}/${msgId || page}`;
          collected.push({
            source: `dejob/${target.channel.toLowerCase()}`,
            id: String(msgId || title),
            url: msgUrl,
            publishedAt: Number.isNaN(publishedMs)
              ? getShanghaiDate()
              : publishedIso.slice(0, 10),
            author: company,
            replies: 0,
            tags: [target.tag, ...(modeM?.[1] ? [modeM[1].trim()] : [])],
            title,
            content,
          });
        }
        if (!pageIds.length) break;
        before = String(Math.min(...pageIds));
      } catch (err) {
        warnings.push(
          `DeJob(@${target.channel} p${page + 1}) 拉取失败: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
        break;
      }
    }
  }
  return collected;
}

async function scanHackerNewsHiring(cutoffMs, warnings) {
  const collected = [];
  const seenIds = new Set();
  try {
    const storyData = await fetchJson(
      'https://hn.algolia.com/api/v1/search_by_date?query=%22Ask+HN%3A+Who+is+hiring%22&tags=story&hitsPerPage=5',
      10000
    );
    const threads = (storyData?.hits || [])
      .filter((h) => /^Ask HN: Who is hiring\?/i.test(h.title || '') && Number(h.num_comments) > 30)
      .slice(0, 1);
    for (const thread of threads) {
      for (let page = 0; page < 3; page += 1) {
        const cData = await fetchJson(
          `https://hn.algolia.com/api/v1/search_by_date?tags=comment,story_${thread.objectID}&hitsPerPage=120&page=${page}`,
          12000
        );
        const hits = cData?.hits || [];
        for (const hit of hits) {
          const hitId = String(hit.objectID || '');
          if (!hitId || seenIds.has(hitId)) continue;
          seenIds.add(hitId);
          const createdMs = Date.parse(hit.created_at || '');
          if (!Number.isNaN(createdMs) && createdMs < cutoffMs) continue;
          const text = stripHtml(hit.comment_text || '');
          if (text.length < 80) continue;
          if (
            /^\s*seeking\b|^\s*applications?\s+closed\b|\bpositions?\s+(?:have\s+been\s+)?filled\b|no longer accepting applications|seeking\s+(?:work|freelance|role|job)|looking for (?:work|a role)|\bwilling to relocate\s*:|\br[eé]sum[eé]\/(?:cv|portfolio)\s*:/i.test(
              text
            )
          ) {
            continue;
          }
          if (!/\bremote\b/i.test(text) || !ROLE_INCLUDE_RE.test(text)) continue;
          if (!/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(text)) continue;
          const hasApacOrGlobal =
            /\b(?:asia|apac|china|shanghai|hangzhou|singapore|hong kong|worldwide|anywhere|global|utc\+8|gmt\+8)\b/i.test(
              text
            );
          if (PORTAL_GEO_EXCLUDE_RE.test(text) && !hasApacOrGlobal) continue;
          const firstLine = text.split(/\s*\|\s*|\n/)[0]?.trim() || 'HN Startup';
          const headerLine = text.slice(0, 130).replace(/\s+/g, ' ').trim();
          collected.push({
            source: 'hn/who-is-hiring',
            id: hitId,
            url: `https://news.ycombinator.com/item?id=${hitId}`,
            publishedAt: (hit.created_at || '').slice(0, 10) || getShanghaiDate(),
            author: hit.author || 'hn',
            replies: 0,
            tags: ['HN WhoIsHiring', 'Remote'],
            title: `${firstLine} — ${headerLine}`.slice(0, 140),
            content: text,
          });
        }
        if (hits.length < 120) break;
      }
    }
  } catch (err) {
    warnings.push(`HN WhoIsHiring 拉取失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  return collected;
}

async function scanLearnBlockchain(cutoffMs, warnings) {
  const collected = [];
  const seenIds = new Set();
  try {
    const html = await fetchText('https://learnblockchain.cn/jobs', 10000);
    const linkRe = /href="(https:\/\/learnblockchain\.cn\/job\/(\d+))"[^>]*>([\s\S]*?)<\/a>/gi;
    for (const m of html.matchAll(linkRe)) {
      const url = m[1];
      const id = m[2];
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      const title = stripHtml(m[3]);
      if (!title) continue;
      const idx = m.index ?? 0;
      const ctx = stripHtml(html.slice(Math.max(0, idx - 120), idx + 600));
      const dateM = ctx.match(/发布于\s*(202\d-\d{2}-\d{2})/);
      const publishedAt = dateM?.[1] || getShanghaiDate();
      const pubMs = Date.parse(`${publishedAt}T00:00:00+08:00`);
      if (!Number.isNaN(pubMs) && pubMs < cutoffMs) continue;
      collected.push({
        source: 'learnblockchain',
        id,
        url,
        publishedAt,
        author: 'learnblockchain',
        replies: 0,
        tags: ['登链社区', 'Web3'],
        title,
        content: ctx,
        detailType: 'learnblockchain',
      });
      if (collected.length >= 30) break;
    }
  } catch (err) {
    warnings.push(`登链社区拉取失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  return collected;
}

async function scanRemoteChina(pages, cutoffMs, warnings) {
  const collected = [];
  const seenIds = new Set();
  for (let page = 1; page <= pages; page += 1) {
    try {
      const html = await fetchText(`https://remote-china.com/jobs?page=${page}`, 10000);
      const cards = html.split('<div class="job-item">').slice(1);
      for (const card of cards) {
        const hrefM = card.match(/href="(\/jobs\/(\d+))"/i);
        const id = hrefM?.[2];
        if (!id || seenIds.has(id)) continue;
        seenIds.add(id);
        const url = `https://remote-china.com/jobs/${id}`;
        const titleM = card.match(/<h3 class="job-title">([\s\S]*?)<\/h3>/i);
        const timeM = card.match(/<time[^>]*datetime="([^"]+)"[^>]*>/i);
        const descM = card.match(/<p class="job-description">([\s\S]*?)<\/p>/i);
        const salaryM = card.match(/<span class="job-salary">([\s\S]*?)<\/span>/i);
        const teamM = card.match(/<span class="job-team-name">([\s\S]*?)<\/span>/i);
        const jobTitle = stripHtml(titleM?.[1] || '');
        const company = stripHtml(teamM?.[1] || '') || '远程工作者';
        const salary = stripHtml(salaryM?.[1] || '');
        const summary = stripHtml(descM?.[1] || '');
        const dtIso = timeM?.[1] || '';
        const pubMs = Date.parse(dtIso);
        if (!Number.isNaN(pubMs) && pubMs < cutoffMs) continue;
        const publishedAt = Number.isNaN(pubMs) ? getShanghaiDate() : dtIso.slice(0, 10);
        if (!jobTitle) continue;
        collected.push({
          source: 'remote-china',
          id,
          url,
          publishedAt,
          author: company,
          replies: 0,
          tags: ['远程工作者', ...(salary ? [salary] : [])],
          title: [company, jobTitle, salary].filter(Boolean).join(' | ').slice(0, 140),
          content: `${company} | ${jobTitle}${salary ? ` | ${salary}` : ''}\n${summary}`,
          detailType: 'remotechina',
        });
      }
    } catch (err) {
      warnings.push(
        `远程工作者(page=${page}) 拉取失败: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
  return collected;
}

async function scanHnJobStories(cutoffMs, warnings) {
  const collected = [];
  try {
    const ids = await fetchJson('https://hacker-news.firebaseio.com/v0/jobstories.json', 8000);
    if (!Array.isArray(ids)) return collected;
    const items = await runPool(ids.slice(0, 20), 6, async (id) => {
      try {
        return await fetchJson(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, 6000);
      } catch {
        return null;
      }
    });
    for (const item of items.filter(Boolean)) {
      const title = stripHtml(item.title || '');
      if (!title) continue;
      const pubMs = item.time ? Number(item.time) * 1000 : NaN;
      if (!Number.isNaN(pubMs) && pubMs < cutoffMs) continue;
      const text = stripHtml(item.text || '');
      const full = `${title}\n${text}`;
      if (!ROLE_INCLUDE_RE.test(full) && !/\b(?:product engineer|design engineer|founding engineer|web engineer)\b/i.test(full)) {
        continue;
      }
      const hasApacOrGlobal =
        /\b(?:asia|apac|china|shanghai|hangzhou|singapore|hong kong|worldwide|anywhere|global|remote)\b/i.test(
          full
        );
      if (PORTAL_GEO_EXCLUDE_RE.test(full) && !hasApacOrGlobal) continue;
      if (/\b(?:nyc|new york|san francisco|\bsf\b|austin|seattle|london|boston|berlin)\b/i.test(title) && !/\bremote\b/i.test(full)) {
        continue;
      }
      collected.push({
        source: 'hn/yc-jobs',
        id: String(item.id),
        url: item.url || `https://news.ycombinator.com/item?id=${item.id}`,
        publishedAt: Number.isNaN(pubMs)
          ? getShanghaiDate()
          : new Date(pubMs).toISOString().slice(0, 10),
        author: item.by || 'yc',
        replies: 0,
        tags: ['HN YC Jobs'],
        title: title.slice(0, 140),
        content: full,
      });
    }
  } catch (err) {
    warnings.push(`HN JobStories 拉取失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  return collected;
}

async function scanOfficialAtsRadar({
  notifiedPortalKeys,
  existingJobKeys,
  blockedCompanies,
  warnings,
}) {
  const hits = [];
  let totalScanned = 0;
  await runPool(ATS_WATCHLIST, 12, async (target) => {
    try {
      let jobs = [];
      let scannedDelta = 0;
      if (target.type === 'feishu') {
        const res = await queryFeishuHireJobs({
          host: target.host,
          portalPath: target.portalPath,
          keywords: ['前端', '全栈', 'Frontend', 'Flutter'],
        });
        jobs = res.jobs;
        scannedDelta = res.totalCount;
      } else if (target.type === 'greenhouse') {
        // Fetch lightweight listing first (cuts OKX/Coinbase payload by ~98%),
        // then fetch job detail only for brand-new matching frontend/fullstack hits.
        const data = await fetchJson(
          `https://boards-api.greenhouse.io/v1/boards/${target.slug}/jobs`,
          12000
        );
        jobs = (data?.jobs || []).map((j) => ({
          id: j.id,
          title: j.title || '',
          location: j.location?.name || '',
          url: j.absolute_url || '',
          publishedAt: (j.updated_at || '').slice(0, 10) || getShanghaiDate(),
          description: '',
          needsGreenhouseDetail: true,
        }));
      } else if (target.type === 'ashby') {
        const data = await fetchJson(
          `https://api.ashbyhq.com/posting-api/job-board/${target.slug}`,
          10000
        );
        jobs = (data?.jobs || []).map((j) => ({
          title: j.title || '',
          location: j.location || (j.isRemote ? 'Remote' : ''),
          url: j.jobUrl || j.applyUrl || '',
          publishedAt: (j.publishedAt || '').slice(0, 10) || getShanghaiDate(),
          description: stripHtml(j.descriptionPlain || j.descriptionHtml || ''),
        }));
      } else if (target.type === 'lever') {
        const data = await fetchJson(
          `https://api.lever.co/v0/postings/${target.slug}?mode=json`,
          10000
        );
        jobs = (Array.isArray(data) ? data : []).map((j) => ({
          title: j.text || '',
          location: j.categories?.location || j.workplaceType || '',
          url: j.hostedUrl || j.applyUrl || '',
          publishedAt: j.createdAt
            ? new Date(j.createdAt).toISOString().slice(0, 10)
            : getShanghaiDate(),
          description: stripHtml(
            [j.descriptionPlain, ...(j.lists || []).map((l) => `${l.text} ${l.content}`)].join(
              ' '
            )
          ),
        }));
      }
      totalScanned += scannedDelta || jobs.length;
      const preMatched = [];
      for (const job of jobs) {
        if (!job.url || !job.title) continue;
        if (
          INTERN_OR_CAMPUS_RE.test(job.title) ||
          NON_DEV_TITLE_RE.test(job.title) ||
          !PORTAL_FE_TITLE_RE.test(job.title)
        ) {
          continue;
        }
        const loc = String(job.location || '');
        if (!isAllowedPortalLocation(loc, { allowEmpty: target.type === 'feishu' })) {
          continue;
        }
        const jobKey = normalizeJobKey(job.url);
        if (existingJobKeys.has(jobKey) || notifiedPortalKeys.has(jobKey)) continue;
        const lowerCheck = `${target.name} ${job.title}`.toLowerCase();
        if (blockedCompanies.some((b) => lowerCheck.includes(b.normalized))) continue;
        preMatched.push({ ...job, jobKey });
      }

      preMatched.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
      await runPool(preMatched.slice(0, 15), 4, async (job) => {
        let description = job.description;
        if (job.needsGreenhouseDetail && job.id) {
          try {
            const detail = await fetchJson(
              `https://boards-api.greenhouse.io/v1/boards/${target.slug}/jobs/${job.id}`,
              8000
            );
            description = stripHtml(detail?.content || '');
          } catch {
            // keep empty description if detail fetch fails
          }
        }
        if (SPOKEN_ENGLISH_EXCLUDE_RE.test(`${job.title} ${description}`)) return;
        hits.push({
          applyMode: 'portal',
          source: `ats/${target.type}`,
          company: target.name,
          jobKey: job.jobKey,
          publishedAt: job.publishedAt,
          location: job.location || (target.type === 'feishu' ? '上海/杭州/远程(待核实)' : ''),
          salary: '官网面议',
          title: job.title,
          url: job.url,
          descriptionSnippet: description.slice(0, 500),
        });
      });
    } catch (err) {
      warnings.push(
        `ATS(${target.name}) 拉取失败: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  });
  return { hits, totalScanned };
}

async function scanGlobalRemotePortals({
  cutoffMs,
  notifiedPortalKeys,
  existingJobKeys,
  blockedCompanies,
  warnings,
}) {
  const hits = [];
  let totalScanned = 0;

  const pushIfMatch = (entry) => {
    if (!entry.url || !entry.title) return;
    if (
      INTERN_OR_CAMPUS_RE.test(entry.title) ||
      NON_DEV_TITLE_RE.test(entry.title) ||
      !PORTAL_FE_TITLE_RE.test(entry.title)
    ) {
      return;
    }
    if (!isAllowedPortalLocation(entry.location, { allowEmpty: true })) return;
    if (SPOKEN_ENGLISH_EXCLUDE_RE.test(`${entry.title} ${entry.description || ''}`)) return;
    const jobKey = normalizeJobKey(entry.url);
    if (existingJobKeys.has(jobKey) || notifiedPortalKeys.has(jobKey)) return;
    const lowerCheck = `${entry.company} ${entry.title}`.toLowerCase();
    if (blockedCompanies.some((b) => lowerCheck.includes(b.normalized))) return;
    const { description, ...rest } = entry;
    hits.push({
      applyMode: 'portal',
      jobKey,
      ...rest,
      descriptionSnippet: (description || '').slice(0, 500),
    });
  };

  await Promise.all([
    (async () => {
      try {
        const data = await fetchJson(
          'https://remotive.com/api/remote-jobs?category=software-dev&limit=50',
          10000
        );
        const jobs = data?.jobs || [];
        totalScanned += jobs.length;
        for (const j of jobs) {
          const pubMs = Date.parse(j.publication_date || '');
          if (!Number.isNaN(pubMs) && pubMs < cutoffMs) continue;
          pushIfMatch({
            source: 'portal/remotive',
            company: j.company_name || 'Unknown',
            publishedAt: (j.publication_date || '').slice(0, 10) || getShanghaiDate(),
            location: j.candidate_required_location || 'Remote',
            salary: j.salary || '未标明',
            title: j.title || '',
            url: j.url || '',
            description: stripHtml(j.description || ''),
          });
        }
      } catch (err) {
        warnings.push(`Remotive 拉取失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    })(),
    (async () => {
      try {
        const data = await fetchJson('https://himalayas.app/jobs/api?limit=50', 10000);
        const jobs = data?.jobs || [];
        totalScanned += jobs.length;
        for (const j of jobs) {
          const pubMs = j.pubDate ? Number(j.pubDate) * 1000 : NaN;
          if (!Number.isNaN(pubMs) && pubMs < cutoffMs) continue;
          const loc =
            Array.isArray(j.locationRestrictions) && j.locationRestrictions.length
              ? j.locationRestrictions.join(', ')
              : 'Worldwide';
          const salary =
            j.minSalary || j.maxSalary
              ? `${j.minSalary || ''}-${j.maxSalary || ''} ${j.currency || 'USD'}`
              : '未标明';
          pushIfMatch({
            source: 'portal/himalayas',
            company: j.companyName || 'Unknown',
            publishedAt: Number.isNaN(pubMs)
              ? getShanghaiDate()
              : new Date(pubMs).toISOString().slice(0, 10),
            location: loc,
            salary,
            title: j.title || '',
            url: j.applicationLink || j.guid || '',
            description: stripHtml(j.description || ''),
          });
        }
      } catch (err) {
        warnings.push(`Himalayas 拉取失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    })(),
    (async () => {
      try {
        const xml = await fetchText('https://cryptocurrencyjobs.co/index.xml', 10000);
        const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
        totalScanned += items.length;
        for (const rawItem of items.slice(0, 50)) {
          const getTag = (tag) => {
            const m = rawItem.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
            return m?.[1] ? decodeHtmlEntities(m[1]).trim() : '';
          };
          const rawTitle = getTag('title');
          const url = getTag('link');
          const pubDate = getTag('pubDate');
          const desc = stripHtml(getTag('description'));
          const pubMs = Date.parse(pubDate);
          if (!Number.isNaN(pubMs) && pubMs < cutoffMs) continue;
          const [rolePart, companyPart] = rawTitle.split(/\s+at\s+/i);
          const isRemote = /remote/i.test(`${rawTitle} ${desc}`);
          pushIfMatch({
            source: 'portal/cryptocurrencyjobs',
            company: companyPart?.trim() || 'Web3 Team',
            publishedAt: Number.isNaN(pubMs)
              ? getShanghaiDate()
              : new Date(pubMs).toISOString().slice(0, 10),
            location: isRemote ? 'Remote' : 'Check Portal',
            salary: 'Web3 官网',
            title: rolePart?.trim() || rawTitle,
            url,
            description: desc,
          });
        }
      } catch (err) {
        warnings.push(
          `CryptocurrencyJobs 拉取失败: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    })(),
    (async () => {
      try {
        const list = await fetchJson('https://remoteok.com/api', 10000);
        const jobs = Array.isArray(list) ? list.filter((j) => j?.position && j?.url) : [];
        totalScanned += jobs.length;
        for (const j of jobs.slice(0, 80)) {
          const pubMs = j.epoch ? Number(j.epoch) * 1000 : Date.parse(j.date || '');
          if (!Number.isNaN(pubMs) && pubMs < cutoffMs) continue;
          const salary =
            j.salary_min || j.salary_max
              ? `${j.salary_min || ''}-${j.salary_max || ''} USD/yr`
              : '未标明';
          pushIfMatch({
            source: 'portal/remoteok',
            company: j.company || 'Unknown',
            publishedAt: Number.isNaN(pubMs)
              ? getShanghaiDate()
              : new Date(pubMs).toISOString().slice(0, 10),
            location: j.location || 'Worldwide',
            salary,
            title: j.position || '',
            url: j.apply_url || j.url || '',
            description: stripHtml(j.description || ''),
          });
        }
      } catch (err) {
        warnings.push(`RemoteOK 拉取失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    })(),
    (async () => {
      try {
        const tags = ['frontend', 'full-stack'];
        const seenUrls = new Set();
        const responses = await Promise.all(
          tags.map((tag) =>
            fetchJson(`https://jobicy.com/api/v2/remote-jobs?count=50&tag=${tag}`, 10000)
          )
        );
        for (const data of responses) {
          const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
          totalScanned += jobs.length;
          for (const j of jobs) {
            if (!j?.url || seenUrls.has(j.url)) continue;
            seenUrls.add(j.url);
            const pubMs = Date.parse(j.pubDate || '');
            if (!Number.isNaN(pubMs) && pubMs < cutoffMs) continue;
            const salary =
              j.annualSalaryMin || j.annualSalaryMax
                ? `${j.annualSalaryMin || ''}-${j.annualSalaryMax || ''} ${j.salaryCurrency || 'USD'}/yr`
                : '未标明';
            pushIfMatch({
              source: 'portal/jobicy',
              company: j.companyName || 'Unknown',
              publishedAt: Number.isNaN(pubMs)
                ? getShanghaiDate()
                : new Date(pubMs).toISOString().slice(0, 10),
              location: j.jobGeo || 'Anywhere',
              salary,
              title: j.jobTitle || '',
              url: j.url || '',
              description: stripHtml(j.jobDescription || j.jobExcerpt || ''),
            });
          }
        }
      } catch (err) {
        warnings.push(`Jobicy 拉取失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    })(),
    (async () => {
      try {
        const list = await fetchJson('https://www.workingnomads.com/api/exposed_jobs/', 10000);
        const jobs = Array.isArray(list) ? list.slice(0, 100) : [];
        totalScanned += jobs.length;
        for (const j of jobs) {
          const pubMs = Date.parse(j.pub_date || '');
          if (!Number.isNaN(pubMs) && pubMs < cutoffMs) continue;
          pushIfMatch({
            source: 'portal/workingnomads',
            company: j.company_name || 'Unknown',
            publishedAt: Number.isNaN(pubMs)
              ? getShanghaiDate()
              : new Date(pubMs).toISOString().slice(0, 10),
            location: j.location || 'Worldwide',
            salary: '未标明',
            title: j.title || '',
            url: j.url || '',
            description: stripHtml(j.description || ''),
          });
        }
      } catch (err) {
        warnings.push(`WorkingNomads 拉取失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    })(),
    (async () => {
      try {
        const data = await fetchJson('https://www.arbeitnow.com/api/job-board-api', 10000);
        const jobs = Array.isArray(data?.data) ? data.data : [];
        totalScanned += jobs.length;
        for (const j of jobs) {
          if (!j?.remote) continue;
          const pubMs = j.created_at ? Number(j.created_at) * 1000 : NaN;
          if (!Number.isNaN(pubMs) && pubMs < cutoffMs) continue;
          pushIfMatch({
            source: 'portal/arbeitnow',
            company: j.company_name || 'Unknown',
            publishedAt: Number.isNaN(pubMs)
              ? getShanghaiDate()
              : new Date(pubMs).toISOString().slice(0, 10),
            location: j.location ? `Remote (${j.location})` : 'Remote',
            salary: '未标明',
            title: j.title || '',
            url: j.url || '',
            description: stripHtml(j.description || ''),
          });
        }
      } catch (err) {
        warnings.push(`Arbeitnow 拉取失败: ${err instanceof Error ? err.message : String(err)}`);
      }
    })(),
  ]);

  return { hits, totalScanned };
}

function prefilterPost(item, { includeParttime, existingJobKeys, blockedCompanies }) {
  const jobKey = normalizeJobKey(item.url);
  if (existingJobKeys.has(jobKey)) {
    return { keep: false, reason: 'ALREADY_IN_LEDGER', jobKey };
  }

  const combinedText = `${item.title}\n${item.tags.join(' ')}\n${item.content}`;
  const lowerCombined = combinedText.toLowerCase();

  for (const blocked of blockedCompanies) {
    if (lowerCombined.includes(blocked.normalized)) {
      return { keep: false, reason: `BLOCKED_COMPANY:${blocked.company}`, jobKey };
    }
  }

  if (!includeParttime) {
    if (item.tags.some((tag) => /外包零活|线上兼职|兼职/.test(tag))) {
      return { keep: false, reason: 'PARTTIME_OR_FREELANCE_TAG', jobKey };
    }
    if (HARD_EXCLUDE_TITLE_RE.test(item.title)) {
      return { keep: false, reason: 'NON_FULLTIME_OR_EXCLUDED_TITLE', jobKey };
    }
  } else if (/用户举报|钓鱼贴|涉游戏灰产|求职|找工作|数据录入/.test(item.title)) {
    return { keep: false, reason: 'EXCLUDED_TITLE', jobKey };
  }

  if (HARD_EXCLUDE_BODY_RE.test(combinedText)) {
    return { keep: false, reason: 'OUTSOURCING_OD_OR_GREY_AREA', jobKey };
  }

  if (SPOKEN_ENGLISH_EXCLUDE_RE.test(combinedText)) {
    return { keep: false, reason: 'FLUENT_SPOKEN_ENGLISH_REQUIRED', jobKey };
  }

  if (
    item.source !== 'ruanyf/weekly' &&
    NON_DEV_TITLE_RE.test(item.title) &&
    !/前端|全栈|frontend|full.?stack/i.test(item.title)
  ) {
    return { keep: false, reason: 'NON_FRONTEND_ROLE_TITLE', jobKey };
  }

  const explicitRoleInBodyRe =
    /(?:前端|全栈|frontend|front-end|full.?stack|flutter|electron|design engineer)\s*(?:工程师|开发|研发|架构|负责人|engineer|developer|lead)/i;
  const pureNonFrontendTitleRe =
    /(?:^|[^\w])(?:java|go(?:lang)?|rust|c\+\+|php|python|ios|android|solidity|量化|合约|撮合|后端|服务端|算法|数据|安全|运维|sre|测试|客服|bd|商务|销售|市场|剪辑|生成师|运营)(?:开发|工程师|研发|架构|专员|经理|岗)?/i;

  const isSingleRoleFeed =
    item.source === 'weworkremotely' || item.source === 'hn/who-is-hiring';
  const titleMatched = ROLE_INCLUDE_RE.test(item.title);
  const multiRoleBodyMatched =
    !isSingleRoleFeed &&
    !titleMatched &&
    !pureNonFrontendTitleRe.test(item.title) &&
    explicitRoleInBodyRe.test(combinedText);

  if (
    item.source !== 'ruanyf/weekly' &&
    !titleMatched &&
    !multiRoleBodyMatched
  ) {
    return { keep: false, reason: 'NOT_FRONTEND_OR_FULLSTACK', jobKey };
  }
  if (item.source === 'ruanyf/weekly' && !ROLE_INCLUDE_RE.test(combinedText)) {
    return { keep: false, reason: 'NOT_FRONTEND_OR_FULLSTACK', jobKey };
  }

  return { keep: true, reason: 'PASSED_PREFILTER', jobKey };
}

async function main() {
  const { values } = parseArgs({
    options: {
      days: { type: 'string', default: '30' },
      'eleduck-pages': { type: 'string', default: '3' },
      ledger: { type: 'string', default: DEFAULT_LEDGER_PATH },
      'include-parttime': { type: 'boolean', default: false },
    },
  });

  const days = Math.max(1, Number.parseInt(values.days, 10) || 30);
  const eleduckPages = Math.min(6, Math.max(1, Number.parseInt(values['eleduck-pages'], 10) || 3));
  const ledgerPath = path.resolve(values.ledger);
  const includeParttime = Boolean(values['include-parttime']);

  const ledger = readLedgerSafe(ledgerPath);
  const today = getShanghaiDate();
  const sentTodayCount = new Set(
    ledger.records.filter((r) => r.date === today).map((r) => r.companyKey)
  ).size;
  const remainingQuota = Math.max(0, 10 - sentTodayCount);
  const existingJobKeys = new Set(ledger.records.map((r) => r.jobKey));
  const notifiedPortalKeys = new Set(ledger.notifiedPortals.map((p) => p.jobKey));
  const existingDirectEmails = new Set(
    ledger.records
      .filter((r) => !r.isHeadhunter && r.contact && r.contact.includes('@'))
      .map((r) => canonicalizeEmail(r.contact))
  );

  const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
  const warnings = [];

  const [
    v2exItems,
    eleduckItems,
    ruanyfItems,
    rebaseItems,
    tintinItems,
    rubyChinaItems,
    wwrItems,
    dejobItems,
    hnItems,
    hnJobStoryItems,
    learnBlockchainItems,
    remoteChinaItems,
    atsRadar,
    globalPortalRadar,
  ] = await Promise.all([
    scanV2ex(cutoffMs, warnings),
    scanEleduck(eleduckPages, cutoffMs, warnings),
    scanRuanyfWeekly(cutoffMs, warnings),
    scanGitHubIssueBoard(
      'rebase-network/who-is-hiring',
      'rebase/web3',
      'Web3',
      'Rebase Web3',
      cutoffMs,
      warnings
    ),
    scanGitHubIssueBoard(
      'OurTinTinLand/TinTin-Job-Board',
      'tintinland/web3',
      'TinTinLand',
      'TinTinLand Web3',
      cutoffMs,
      warnings
    ),
    scanRubyChina(cutoffMs, warnings),
    scanWeWorkRemotely(cutoffMs, warnings),
    scanDeJobTelegram(cutoffMs, warnings),
    scanHackerNewsHiring(cutoffMs, warnings),
    scanHnJobStories(cutoffMs, warnings),
    scanLearnBlockchain(cutoffMs, warnings),
    scanRemoteChina(3, cutoffMs, warnings),
    scanOfficialAtsRadar({
      notifiedPortalKeys,
      existingJobKeys,
      blockedCompanies: ledger.blockedCompanies,
      warnings,
    }),
    scanGlobalRemotePortals({
      cutoffMs,
      notifiedPortalKeys,
      existingJobKeys,
      blockedCompanies: ledger.blockedCompanies,
      warnings,
    }),
  ]);

  const rawMap = new Map();
  for (const item of [
    ...v2exItems,
    ...eleduckItems,
    ...ruanyfItems,
    ...rebaseItems,
    ...tintinItems,
    ...rubyChinaItems,
    ...wwrItems,
    ...dejobItems,
    ...hnItems,
    ...hnJobStoryItems,
    ...learnBlockchainItems,
    ...remoteChinaItems,
  ]) {
    if (!item.url) continue;
    const key = normalizeJobKey(item.url);
    if (!rawMap.has(key)) {
      rawMap.set(key, item);
    }
  }

  const candidates = [];
  const filteredOut = [];

  for (const item of rawMap.values()) {
    const check = prefilterPost(item, {
      includeParttime,
      existingJobKeys,
      blockedCompanies: ledger.blockedCompanies,
    });
    if (!check.keep) {
      filteredOut.push({
        source: item.source,
        publishedAt: item.publishedAt,
        title: item.title,
        url: item.url,
        reason: check.reason,
      });
      continue;
    }
    candidates.push({ ...item, jobKey: check.jobKey });
  }

  // Sort newest-first BEFORE per-source detail fetching so every source gets fair newest quota
  candidates.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  const detailCounters = { eleduck: 0, rubychina: 0, learnblockchain: 0, remotechina: 0 };
  const detailResults = await runPool(candidates, 6, async (c) => {
    const type = c.detailType;
    delete c.detailType;
    if (!type) return c;

    detailCounters[type] = (detailCounters[type] || 0) + 1;
    if (detailCounters[type] > (PER_SOURCE_DETAIL_LIMIT[type] || 10)) {
      return c;
    }

    if (type === 'eleduck') {
      const detail = await fetchEleduckDetail(c.id);
      if (detail?.hidden) {
        filteredOut.push({
          source: c.source,
          publishedAt: c.publishedAt,
          title: c.title,
          url: c.url,
          reason: `ELEDUCK_HIDDEN:${detail.reason}`,
        });
        return null;
      }
      if (detail?.content && detail.content.length > c.content.length) {
        c.content = detail.content;
      }
    } else if (type === 'rubychina') {
      const full = await fetchRubyChinaDetail(c.id);
      if (full) c.content = full;
    } else if (type === 'learnblockchain') {
      const full = await fetchLearnBlockchainDetail(c.url);
      if (full && full.length > c.content.length) c.content = full;
    } else if (type === 'remotechina') {
      const full = await fetchRemoteChinaDetail(c.url);
      if (full && full.length > c.content.length) c.content = full;
    }
    return c;
  });

  const enrichedCandidates = [];
  for (const c of detailResults.filter(Boolean)) {
    // Re-check body filters after full detail expansion
    if (HARD_EXCLUDE_BODY_RE.test(c.content)) {
      filteredOut.push({
        source: c.source,
        publishedAt: c.publishedAt,
        title: c.title,
        url: c.url,
        reason: 'OUTSOURCING_OD_OR_GREY_AREA_DETAIL',
      });
      continue;
    }
    if (SPOKEN_ENGLISH_EXCLUDE_RE.test(c.content)) {
      filteredOut.push({
        source: c.source,
        publishedAt: c.publishedAt,
        title: c.title,
        url: c.url,
        reason: 'FLUENT_SPOKEN_ENGLISH_REQUIRED_DETAIL',
      });
      continue;
    }

    const contacts = extractContacts(c.content);
    if (notifiedPortalKeys.has(c.jobKey)) {
      filteredOut.push({
        source: c.source,
        publishedAt: c.publishedAt,
        title: c.title,
        url: c.url,
        reason: 'ALREADY_NOTIFIED_JOB',
      });
      continue;
    }
    const dupEmail = contacts.emails.find((email) =>
      existingDirectEmails.has(canonicalizeEmail(email))
    );
    if (dupEmail) {
      filteredOut.push({
        source: c.source,
        publishedAt: c.publishedAt,
        title: c.title,
        url: c.url,
        reason: `ALREADY_APPLIED_EMAIL:${dupEmail}`,
      });
      continue;
    }

    const notableInvestors = extractNotableInvestors(`${c.title}\n${c.content}`);

    enrichedCandidates.push({
      applyMode: contacts.emails.length ? 'email' : 'manual',
      source: c.source,
      jobKey: c.jobKey,
      publishedAt: c.publishedAt,
      author: c.author,
      replies: c.replies,
      tags: c.tags,
      title: c.title,
      url: c.url,
      contacts,
      ...(notableInvestors.length ? { notableInvestors } : {}),
      content: c.content.slice(0, 2400),
    });
  }

  const portalRadarMap = new Map();
  for (const p of [...atsRadar.hits, ...globalPortalRadar.hits]) {
    if (!portalRadarMap.has(p.jobKey)) {
      portalRadarMap.set(p.jobKey, p);
    }
  }
  const portalRadar = [...portalRadarMap.values()].sort((a, b) =>
    b.publishedAt.localeCompare(a.publishedAt)
  );

  recordHeartbeat('scan', {
    today,
    candidatesCount: enrichedCandidates.length,
    portalRadarCount: portalRadar.length,
    atsJobsScanned: atsRadar.totalScanned,
    globalPortalJobsScanned: globalPortalRadar.totalScanned,
    warningsCount: warnings.length,
  });

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        scannedAt: new Date().toISOString(),
        today,
        remainingQuota,
        windowDays: days,
        stats: {
          v2exFetched: v2exItems.length,
          eleduckFetched: eleduckItems.length,
          ruanyfFetched: ruanyfItems.length,
          rebaseWeb3Fetched: rebaseItems.length,
          tintinLandFetched: tintinItems.length,
          rubyChinaFetched: rubyChinaItems.length,
          wwrFetched: wwrItems.length,
          dejobTgFetched: dejobItems.length,
          hnHiringFetched: hnItems.length,
          hnJobStoriesFetched: hnJobStoryItems.length,
          learnBlockchainFetched: learnBlockchainItems.length,
          remoteChinaFetched: remoteChinaItems.length,
          atsJobsScanned: atsRadar.totalScanned,
          globalPortalJobsScanned: globalPortalRadar.totalScanned,
          candidatesCount: enrichedCandidates.length,
          portalRadarCount: portalRadar.length,
          filteredOutCount: filteredOut.length,
        },
        warnings,
        candidates: enrichedCandidates,
        portalRadar,
        filteredSamples: filteredOut.slice(0, 12),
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
