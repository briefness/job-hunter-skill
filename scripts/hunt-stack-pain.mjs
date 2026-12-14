#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { ghApiJson, IGNORED_EMAIL_RE, runPool } from './shared.mjs';

const STACK_REPOS = [
  { repo: 'WebAV-Tech/WebAV', label: 'WebAV 浏览器音视频', days: 180, checkOrgForks: true },
  { repo: 'leaferjs/leafer-ui', label: 'LeaferJS 高性能画布', days: 90, checkOrgForks: true },
  { repo: 'umijs/qiankun', label: 'Qiankun 微前端', days: 90, checkOrgForks: false },
  { repo: 'remotion-dev/remotion', label: 'Remotion AI 视频渲染', days: 60, checkOrgForks: false },
];

const DEPENDENCY_HUNTS = [
  {
    stack: 'WebAV (@webav/av-cliper)',
    query: '"@webav/av-cliper" filename:package.json -org:WebAV-Tech',
  },
  {
    stack: 'LeaferJS (leafer-ui)',
    query: '"leafer-ui" filename:package.json -user:leaferjs -org:leaferjs',
  },
];

const PAIN_SIGNAL_RE =
  /生产|线上|商用|企业|项目|卡顿|崩溃|内存|泄漏|oom|白屏|导出|合成|多轨|剪辑|帧率|fps|渲染|性能|画布|微前端|子应用|沙箱|打包|体积|crash|memory|leak|lag|slow|export|production|performance|render|video|canvas/i;

async function resolveAuthorLeads(logins) {
  const unique = [...new Set(logins.filter(Boolean))];
  const map = new Map();
  await runPool(unique, 6, async (login) => {
    const [profile, orgs] = await Promise.all([
      ghApiJson(`users/${login}`, { timeoutMs: 7000 }),
      ghApiJson(`users/${login}/orgs?per_page=5`, { timeoutMs: 7000 }),
    ]);
    if (!profile) return;
    const email =
      profile.email && !IGNORED_EMAIL_RE.test(profile.email) ? profile.email.trim() : '';
    map.set(login, {
      login,
      name: profile.name || login,
      company: String(profile.company || '').trim(),
      location: String(profile.location || '').trim(),
      blog: String(profile.blog || '').trim(),
      email,
      twitter: profile.twitter_username ? `@${profile.twitter_username}` : '',
      bio: String(profile.bio || '').trim().slice(0, 120),
      orgs: Array.isArray(orgs) ? orgs.map((o) => o.login).filter(Boolean) : [],
      profileUrl: profile.html_url,
    });
  });
  return map;
}

async function scanOrgForks(repo, label) {
  const forks = await ghApiJson(`repos/${repo}/forks?sort=newest&per_page=80`);
  if (!Array.isArray(forks)) return [];
  const orgForks = forks.filter((f) => f.owner?.type === 'Organization');
  return runPool(orgForks.slice(0, 12), 5, async (f) => {
    const orgInfo = await ghApiJson(`orgs/${f.owner.login}`, { timeoutMs: 7000 });
    return {
      stack: label,
      sourceRepo: repo,
      orgLogin: f.owner.login,
      orgName: orgInfo?.name || f.owner.login,
      description: String(orgInfo?.description || '').slice(0, 140),
      location: orgInfo?.location || '',
      website: orgInfo?.blog || '',
      email:
        orgInfo?.email && !IGNORED_EMAIL_RE.test(orgInfo.email) ? orgInfo.email.trim() : '',
      twitter: orgInfo?.twitter_username ? `@${orgInfo.twitter_username}` : '',
      forkedAt: (f.created_at || '').slice(0, 10),
      pushedAt: (f.pushed_at || '').slice(0, 10),
      orgUrl: `https://github.com/${f.owner.login}`,
      forkUrl: f.html_url,
    };
  });
}

async function scanRepoPainIssues(cfg) {
  const cutoffMs = Date.now() - cfg.days * 24 * 60 * 60 * 1000;
  const issues = await ghApiJson(
    `repos/${cfg.repo}/issues?state=all&per_page=60&sort=created&direction=desc`
  );
  if (!Array.isArray(issues)) return [];
  const maintainer = cfg.repo.split('/')[0].toLowerCase();
  const hits = [];
  for (const item of issues) {
    if (item.pull_request) continue;
    const createdMs = Date.parse(item.created_at || '');
    if (!Number.isNaN(createdMs) && createdMs < cutoffMs) continue;
    const login = item.user?.login || '';
    if (!login || login.toLowerCase() === maintainer || /\[bot\]$/i.test(login)) continue;
    const text = `${item.title || ''}\n${(item.body || '').slice(0, 1000)}`;
    if (!PAIN_SIGNAL_RE.test(text)) continue;
    const isChinese = /[\u4e00-\u9fa5]/.test(text);
    if (
      cfg.repo.startsWith('remotion-dev/') &&
      !isChinese &&
      !/editor|studio|timeline|saas|export|company|team/i.test(text)
    ) {
      continue;
    }
    hits.push({
      stack: cfg.label,
      repo: cfg.repo,
      issueNumber: item.number,
      state: item.state,
      createdAt: (item.created_at || '').slice(0, 10),
      title: String(item.title || '').replace(/\s+/g, ' ').trim().slice(0, 110),
      url: item.html_url,
      authorLogin: login,
      isChinese,
      snippet: String(item.body || '').replace(/\s+/g, ' ').trim().slice(0, 220),
    });
  }
  return hits;
}

async function scanDependencyAdopters(depCfg) {
  const res = await ghApiJson(`search/code?q=${encodeURIComponent(depCfg.query)}&per_page=30`);
  const items = Array.isArray(res?.items) ? res.items : [];
  const uniqueRepos = [...new Set(items.map((i) => i.repository?.full_name).filter(Boolean))];

  const enriched = await runPool(uniqueRepos.slice(0, 18), 6, async (fullName) => {
    const repo = await ghApiJson(`repos/${fullName}`, { timeoutMs: 7000 });
    if (!repo || repo.fork || repo.archived) return null;
    const stars = Number(repo.stargazers_count || 0);
    const isOrg = repo.owner?.type === 'Organization';
    if (stars < 10 && !isOrg) return null;
    const ownerEndpoint = isOrg ? `orgs/${repo.owner.login}` : `users/${repo.owner.login}`;
    const ownerInfo = await ghApiJson(ownerEndpoint, { timeoutMs: 7000 });
    const email =
      ownerInfo?.email && !IGNORED_EMAIL_RE.test(ownerInfo.email) ? ownerInfo.email.trim() : '';
    return {
      stack: depCfg.stack,
      repo: repo.full_name,
      ownerType: repo.owner?.type || 'User',
      stars,
      pushedAt: (repo.pushed_at || '').slice(0, 10),
      homepage: repo.homepage || ownerInfo?.blog || '',
      description: String(repo.description || '').slice(0, 140),
      ownerName: ownerInfo?.name || repo.owner?.login || '',
      company: ownerInfo?.company || '',
      location: ownerInfo?.location || '',
      email,
      twitter: ownerInfo?.twitter_username ? `@${ownerInfo.twitter_username}` : '',
      url: repo.html_url,
    };
  });

  return enriched
    .filter(Boolean)
    .sort((a, b) => b.stars - a.stars || b.pushedAt.localeCompare(a.pushedAt));
}

async function main() {
  const { values } = parseArgs({
    options: {
      'max-leads': { type: 'string', default: '25' },
    },
  });
  const maxLeads = Math.max(5, Number.parseInt(values['max-leads'], 10) || 25);

  const [issueBatches, orgForkBatches, depAdopterBatches] = await Promise.all([
    Promise.all(STACK_REPOS.map(scanRepoPainIssues)),
    Promise.all(
      STACK_REPOS.filter((r) => r.checkOrgForks).map((r) => scanOrgForks(r.repo, r.label))
    ),
    Promise.all(DEPENDENCY_HUNTS.map(scanDependencyAdopters)),
  ]);

  const allPainIssues = issueBatches.flat();
  const authorMap = await resolveAuthorLeads(allPainIssues.map((i) => i.authorLogin));

  const qualifiedLeads = allPainIssues
    .map((issue) => {
      const author = authorMap.get(issue.authorLogin) || null;
      if (!author) return null;
      if (!author.company && !author.orgs.length && !author.email && !author.blog) {
        return null;
      }
      let score = 0;
      if (author.company) score += 4;
      if (author.orgs.length) score += 3;
      if (author.email) score += 3;
      if (author.blog) score += 2;
      if (issue.isChinese) score += 2;
      if (
        /shanghai|上海|china|中国|hangzhou|beijing|shenzhen|singapore|remote/i.test(
          `${author.location} ${author.bio} ${author.company}`
        )
      ) {
        score += 3;
      }
      return { score, ...issue, author };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score || b.createdAt.localeCompare(a.createdAt));

  const seenAuthor = new Set();
  const uniqueLeads = [];
  for (const lead of qualifiedLeads) {
    if (seenAuthor.has(lead.authorLogin)) continue;
    seenAuthor.add(lead.authorLogin);
    uniqueLeads.push(lead);
    if (uniqueLeads.length >= maxLeads) break;
  }

  const orgForks = orgForkBatches
    .flat()
    .sort((a, b) => b.pushedAt.localeCompare(a.pushedAt));
  const dependencyAdopters = depAdopterBatches
    .flat()
    .sort((a, b) => b.stars - a.stars || b.pushedAt.localeCompare(a.pushedAt));

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        scannedAt: new Date().toISOString(),
        stats: {
          reposScanned: STACK_REPOS.length,
          rawPainIssues: allPainIssues.length,
          qualifiedAuthorLeads: uniqueLeads.length,
          orgForkCompanies: orgForks.length,
          dependencyAdoptersCount: dependencyAdopters.length,
        },
        dependencyAdopters,
        orgForkCompanies: orgForks,
        painAuthorLeads: uniqueLeads,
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
