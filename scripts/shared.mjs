import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const TIMEZONE = 'Asia/Shanghai';

export function resolveJobHunterHome() {
  const envHome = process.env.JOB_HUNTER_HOME?.trim();
  if (envHome) return path.resolve(envHome);
  const homeDir = os.homedir();
  const portableHome = path.join(homeDir, '.job-hunter');
  if (
    fs.existsSync(path.join(portableHome, 'ledger.json')) ||
    fs.existsSync(path.join(portableHome, 'config.json'))
  ) {
    return portableHome;
  }
  const legacyHome = path.join(homeDir, '.gemini', 'antigravity', 'scratch', 'job-hunter');
  if (fs.existsSync(legacyHome)) {
    return legacyHome;
  }
  return portableHome;
}

export const JOB_HUNTER_HOME = resolveJobHunterHome();
export const DEFAULT_CONFIG_PATH = path.join(JOB_HUNTER_HOME, 'config.json');
export const DEFAULT_LEDGER_PATH = path.join(JOB_HUNTER_HOME, 'ledger.json');
export const DEFAULT_TARGETS_PATH = path.join(JOB_HUNTER_HOME, 'ecosystem-targets.json');
export const DEFAULT_HEARTBEAT_PATH = path.join(JOB_HUNTER_HOME, 'heartbeat.json');

export function readConfigSafe(configPath = DEFAULT_CONFIG_PATH) {
  if (!configPath || !fs.existsSync(configPath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function resolveLarkCliBin(config = {}) {
  const candidates = [
    process.env.LARK_CLI_BIN?.trim(),
    typeof config?.larkCliBin === 'string' ? config.larkCliBin.trim() : '',
    path.join(os.homedir(), 'n', 'bin', 'lark-cli'),
    '/opt/homebrew/bin/lark-cli',
    '/usr/local/bin/lark-cli',
  ].filter(Boolean);
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  return 'lark-cli';
}

export const FETCH_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json, application/xml, text/xml, text/html;q=0.9,*/*;q=0.8',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
};

export const HARD_EXCLUDE_BODY_RE =
  /华为\s*od|德科\s*od|科锐\s*od|人力外包|驻场开发|派驻甲方|包网|综合盘|菠菜|杀猪盘|游戏外挂|dma上位机|反作弊适配|inline\s*hook/i;

export const SPOKEN_ENGLISH_EXCLUDE_RE =
  /英语(?:口语|听说)流利|中英双语流利|流利(?:的)?英语(?:口语|交流|沟通)|全英文(?:面试|沟通|会议|工作环境)|面试全程(?:使用)?英文|用英文完成面试|英文完成面试沟通|英语作为(?:日常)?工作语言|日常全英文|bilingual\s+(?:english|mandarin)[/\s&]+(?:mandarin|chinese|english)\s+(?:is\s+)?required|fluent\s+(?:spoken\s+)?english|native(?:-level)?\s+english|excellent\s+(?:verbal|spoken)(?:\s+and\s+written)?\s+(?:english|communication)|strong\s+verbal(?:\s+and\s+written)?\s+(?:english|communication)|verbal\s+fluency\s+in\s+english|must\s+be\s+fluent\s+in\s+english|fluent\s+in\s+(?:both\s+)?(?:written\s+and\s+spoken\s+)?english|full\s+professional\s+proficiency\s+in\s+english|english\s+as\s+(?:a\s+|the\s+)?(?:primary\s+)?working\s+language/i;

export const PORTAL_GEO_INCLUDE_RE =
  /shanghai|上海|hangzhou|杭州|china|中国|hong kong|香港|singapore|新加坡|apac|asia|亚太|remote|远程|global|anywhere|worldwide/i;

export const PORTAL_FE_TITLE_RE =
  /\b(?:front.?end|full.?stack|react|vue|typescript|next\.?js|flutter|electron|web3.*engineer|ui engineer|web engineer|design engineer|product engineer|client engineer|canvas|webgl)\b|前端|全栈/i;

export const INTERN_OR_CAMPUS_RE = /实习|校招|\bintern(?:ship)?\b/i;

export const NON_DEV_TITLE_RE =
  /声学前端|语音前端|游戏策划|原画师|动画师|美术|游戏UI|交互设计|UI设计|运维|SRE|测试开发|渗透|安全攻防|产品经理|运营|市场|商务|销售|BD|合规|法务|会计|财务|行政|HR|招聘顾问|招聘|Learning & Development|Director.*Learning|General Counsel|Product Manager|Big Data|Data Engineer|Marketing|Recruiter|Designer|Sales|Account Executive|Customer Success|Legal/i;

export const PORTAL_GEO_EXCLUDE_RE =
  /usa only|us only|united states only|north america only|europe only|emea only|uk only|latam only|canada only|remote\s*(?:[-–—,]\s*|\(\s*)(?:usa|us|united states|canada|uk|united kingdom|europe|eu|emea|latam|brazil|mexico|argentina|india|germany|france)\b|argentina|brazil|mexico/i;

const NON_SH_HZ_CITY_RE =
  /北京|\bbeijing\b|深圳|\bshenzhen\b|广州|\bguangzhou\b|成都|\bchengdu\b|武汉|\bwuhan\b|南京|\bnanjing\b|苏州|\bsuzhou\b|西安|\bxi'?an\b|厦门|\bxiamen\b|重庆|\bchongqing\b|天津|\btianjin\b|珠海|\bzhuhai\b|东莞|\bdongguan\b|香港|\bhong\s*kong\b|新加坡|\bsingapore\b|台北|\btaipei\b|东京|\btokyo\b/i;

const NON_TARGET_REMOTE_REGION_RE =
  /\b(?:usa|us|united states|canada|uk|united kingdom|europe|eu|emea|latam|latin america|brazil|mexico|argentina|india|germany|france|australia)\b/i;

/**
 * Determine whether a portal job location matches target cities (Shanghai/Hangzhou),
 * eligible remote scopes, or non-city-specific China/APAC listings.
 */
export function isAllowedPortalLocation(location, { allowEmpty = false } = {}) {
  const loc = String(location ?? '').trim();
  if (!loc) return allowEmpty;

  const hasTargetCity = /shanghai|上海|hangzhou|杭州/i.test(loc);
  const hasRemote = /\bremote\b|远程|anywhere|worldwide|global/i.test(loc);
  const hasApacOrGlobal =
    /shanghai|上海|hangzhou|杭州|apac|asia|worldwide|anywhere|global/i.test(loc);

  if (PORTAL_GEO_EXCLUDE_RE.test(loc) && !hasApacOrGlobal) {
    return false;
  }
  if (hasTargetCity) {
    return true;
  }
  if (hasRemote) {
    if (NON_TARGET_REMOTE_REGION_RE.test(loc) && !hasApacOrGlobal) {
      return false;
    }
    return true;
  }
  if (NON_SH_HZ_CITY_RE.test(loc)) {
    return false;
  }
  if (/china|中国|apac|asia|亚太/i.test(loc)) {
    return true;
  }
  return false;
}

export const NOTABLE_INVESTOR_RE =
  /雷军|顺为(?:资本)?|陆奇|奇绩创坛|王兴|龙珠|张一鸣|红杉(?:中国)?|\bHongShan\b|五源(?:资本)?|真格(?:基金)?|源码(?:资本)?|线性资本|高瓴|蓝驰(?:创投)?|明势(?:资本)?|经纬|启明(?:创投)?|金沙江|朱啸虎|李开复|创新工场|王慧文|峰瑞|\bIDG\b/i;

export const MATURE_STAGE_RE =
  /已上市|登陆科创板|港交所上市|纳斯达克上市|纽交所上市|\bIPO\b|Pre-IPO|[D-G]\+?轮|Series\s+[D-G]\b/i;

export const MATURE_COMPANY_NAME_RE =
  /^(?:小米|金山|阿里|腾讯|字节|美团|百度|华为|京东|网易|拼多多|滴滴|快手|哔哩哔哩|B站|携程|小红书|智谱|宇树|大疆|商汤|旷视)/i;

const INVESTOR_CANONICAL_MAP = [
  [/^顺为/i, '顺为资本'],
  [/^(?:红杉|hongshan)/i, '红杉中国'],
  [/^真格/i, '真格基金'],
  [/^五源/i, '五源资本'],
  [/^源码/i, '源码资本'],
  [/^蓝驰/i, '蓝驰创投'],
  [/^明势/i, '明势资本'],
  [/^启明/i, '启明创投'],
  [/^idg$/i, 'IDG'],
];

/**
 * Extract deduplicated canonical notable VC / angel investor names from text.
 */
export function extractNotableInvestors(text) {
  const matches = String(text ?? '').match(new RegExp(NOTABLE_INVESTOR_RE.source, 'gi')) || [];
  const normalized = new Set();
  for (const raw of matches) {
    const trimmed = raw.trim();
    const mapped = INVESTOR_CANONICAL_MAP.find(([re]) => re.test(trimmed))?.[1] || trimmed;
    normalized.add(mapped);
  }
  return [...normalized];
}

/**
 * Filter out mature big companies and late/IPO-stage companies.
 * Only checks company/title prefix against MATURE_COMPANY_NAME_RE so early
 * startups backed by big-tech investors or ex-big-tech founders are preserved.
 */
export function isPotentialEarlyCompany(nameOrTitle, contextText = '') {
  if (MATURE_COMPANY_NAME_RE.test(String(nameOrTitle ?? '').trim())) return false;
  if (MATURE_STAGE_RE.test(`${nameOrTitle}\n${contextText}`)) return false;
  return true;
}

export const IGNORED_EMAIL_RE =
  /^(?:noreply|no-reply|donotreply|candidate_accommodations|reasonableaccommodations|accessibleinterviewing|accommodations|support|privacy|legal|press|media|security|abuse|dmca|copyright|sales|marketing|pr|bd|ir|compliance|help|billing|info|admin|webmaster|postmaster|example|user|name|you|feedback|qinquan|api|shop|kol-connect|service)@|^nami@upchain\.pro$|noreply\.github\.com$|sentry\.|wixpress\.com$|example\.com$|schema\.org$|acme\.dev$|yourbrand\.com$|myapp\.dev$|company\.com$|work\.dev$|home\.dev$/i;

const PLAIN_EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PRIORITY_RECRUIT_EMAIL_RE =
  /^(?:jobs|careers|career|hr|talent|recruit|recruiting|join|joinus|hiring|people|founder|founders|ceo|cto|hi|hello|team|contact)@/i;

export function getShanghaiDate(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function canonicalizeEmail(rawEmail) {
  const cleaned = String(rawEmail ?? '')
    .replace(/\s*\(base64解码\)\s*/gi, '')
    .replace(/^u003[ce]/i, '')
    .trim()
    .toLowerCase();
  const atIdx = cleaned.indexOf('@');
  if (atIdx <= 0) return cleaned;
  const local = cleaned.slice(0, atIdx).split('+')[0];
  const domain = cleaned.slice(atIdx + 1);
  if (!local || !domain) return cleaned;
  return `${local}@${domain}`;
}

export function decodeHtmlEntities(str) {
  return String(str ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x2F;/gi, '/')
    .replace(/&#x27;/gi, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

export function stripHtml(str) {
  return decodeHtmlEntities(str)
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractEmails(text, { includeObfuscated = true, includeBase64 = true } = {}) {
  const source = decodeHtmlEntities(String(text ?? ''))
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/\\u003[ce]/gi, ' ');
  const emails = new Set();
  const base64Decoded = new Set();

  const addIfValid = (raw, fromB64 = false) => {
    const clean = String(raw ?? '')
      .replace(/^u003[ce]/i, '')
      .trim();
    if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(clean)) return;
    if (IGNORED_EMAIL_RE.test(clean)) return;
    if (/^[a-f0-9]{24,}@/i.test(clean)) return;
    if (/\.(?:png|jpg|jpeg|svg|webp|gif|css|js|woff|ttf)$/i.test(clean)) return;
    emails.add(clean);
    if (fromB64) base64Decoded.add(clean);
  };

  for (const m of source.match(PLAIN_EMAIL_RE) || []) {
    addIfValid(m, false);
  }

  if (includeObfuscated) {
    const obf =
      source.match(
        /[a-zA-Z0-9._%+-]+\s*(?:\(AT\)|\[at\]|#)\s*[a-zA-Z0-9.-]+(?:\(DOT\)|\[dot\]|\.)[a-zA-Z]{2,}/gi
      ) || [];
    for (const raw of obf) {
      addIfValid(
        raw
          .replace(/\s*(?:\(AT\)|\[at\]|#)\s*/gi, '@')
          .replace(/\s*(?:\(DOT\)|\[dot\])\s*/gi, '.'),
        false
      );
    }
  }

  if (includeBase64) {
    const b64Tokens = source.match(/\b[A-Za-z0-9+/]{16,}={0,2}\b/g) || [];
    for (const token of b64Tokens) {
      try {
        const decoded = Buffer.from(token, 'base64').toString('utf8').trim();
        addIfValid(decoded, true);
      } catch {
        // ignore non-base64 tokens
      }
    }
  }

  const sorted = [...emails].sort(
    (a, b) => Number(PRIORITY_RECRUIT_EMAIL_RE.test(b)) - Number(PRIORITY_RECRUIT_EMAIL_RE.test(a))
  );
  return {
    emails: sorted,
    base64DecodedEmails: [...base64Decoded],
  };
}

export function extractTelegrams(text) {
  const withoutEmails = String(text ?? '').replace(PLAIN_EMAIL_RE, ' ');
  const matches =
    withoutEmails.match(
      /(?:\b(?:tg|telegram)\s*[:：]\s*@?[a-zA-Z0-9_]{4,}|t\.me\/[a-zA-Z0-9_]{4,}|(?<![a-zA-Z0-9._%+-])@[a-zA-Z][a-zA-Z0-9_]{4,})/gi
    ) || [];
  return [
    ...new Set(
      matches
        .map((m) => m.replace(/^(?:tg|telegram)\s*[:：]\s*/i, '').trim())
        .filter((m) => !/^@dejob_/i.test(m) && !/t\.me\/dejob_/i.test(m))
    ),
  ];
}

export function extractWechats(text) {
  const source = decodeHtmlEntities(String(text ?? ''));
  const found = new Set();
  const re =
    /(?:微信(?:号)?|wechat|wx|(?<![a-zA-Z0-9])v)\s*[:：]\s*([a-zA-Z0-9_+/=-]{5,40})/gi;
  for (const m of source.matchAll(re)) {
    const raw = m[1].trim();
    if (!raw || /^base64$/i.test(raw)) continue;
    if (/^[A-Za-z0-9+/]{12,}={0,2}$/.test(raw)) {
      try {
        const decoded = Buffer.from(raw, 'base64').toString('utf8').trim();
        if (/^[a-zA-Z0-9_.-]{5,30}$/.test(decoded) && !decoded.includes('@')) {
          found.add(decoded);
          continue;
        }
      } catch {
        // fall through to raw handle
      }
    }
    if (/^[a-zA-Z0-9_-]{5,24}$/.test(raw)) {
      found.add(raw);
    }
  }
  return [...found];
}

export function extractContacts(text) {
  const { emails, base64DecodedEmails } = extractEmails(text);
  const telegrams = extractTelegrams(text);
  const wechats = extractWechats(text);
  return {
    emails,
    ...(base64DecodedEmails.length ? { base64DecodedEmails } : {}),
    telegrams,
    ...(wechats.length ? { wechats } : {}),
  };
}

export function readLedgerSafe(ledgerPath = DEFAULT_LEDGER_PATH) {
  if (!fs.existsSync(ledgerPath)) {
    return { records: [], blockedCompanies: [], notifiedReplies: [], notifiedPortals: [] };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
    return {
      records: Array.isArray(parsed?.records) ? parsed.records : [],
      blockedCompanies: Array.isArray(parsed?.blockedCompanies) ? parsed.blockedCompanies : [],
      notifiedReplies: Array.isArray(parsed?.notifiedReplies) ? parsed.notifiedReplies : [],
      notifiedPortals: Array.isArray(parsed?.notifiedPortals) ? parsed.notifiedPortals : [],
    };
  } catch {
    return { records: [], blockedCompanies: [], notifiedReplies: [], notifiedPortals: [] };
  }
}

let cachedProxyPromise = null;
async function detectLocalProxy() {
  if (!cachedProxyPromise) {
    cachedProxyPromise = (async () => {
      const envProxy =
        process.env.HTTPS_PROXY ||
        process.env.https_proxy ||
        process.env.HTTP_PROXY ||
        process.env.http_proxy ||
        '';
      if (envProxy.trim()) return envProxy.trim();
      if (process.platform !== 'darwin') return '';
      try {
        const { stdout } = await execFileAsync('scutil', ['--proxy'], { timeout: 2000 });
        const httpsOn = /HTTPSEnable\s*:\s*1/.test(stdout);
        const httpsHost = stdout.match(/HTTPSProxy\s*:\s*(\S+)/)?.[1];
        const httpsPort = stdout.match(/HTTPSPort\s*:\s*(\d+)/)?.[1];
        if (httpsOn && httpsHost && httpsPort) {
          return `http://${httpsHost}:${httpsPort}`;
        }
        const httpOn = /HTTPEnable\s*:\s*1/.test(stdout);
        const httpHost = stdout.match(/HTTPProxy\s*:\s*(\S+)/)?.[1];
        const httpPort = stdout.match(/HTTPPort\s*:\s*(\d+)/)?.[1];
        if (httpOn && httpHost && httpPort) {
          return `http://${httpHost}:${httpPort}`;
        }
      } catch {
        // ignore if scutil unavailable
      }
      return '';
    })();
  }
  return cachedProxyPromise;
}

const PROXY_FIRST_HOSTS_RE =
  /(?:^|\.)(?:greenhouse\.io|ashbyhq\.com|lever\.co|remotive\.com|himalayas\.app|cryptocurrencyjobs\.co|remoteok\.com|jobicy\.com|workingnomads\.com|arbeitnow\.com|weworkremotely\.com|t\.me|news\.google\.com|hn\.algolia\.com|hacker-news\.firebaseio\.com|api\.github\.com|techcrunch\.com|yc-oss\.github\.io|v2ex\.com)$/i;

function extractHostname(rawUrl) {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

async function curlViaProxy(url, timeoutMs, extraHeaders = {}) {
  const proxy = await detectLocalProxy();
  if (!proxy) return null;
  const sec = Math.max(3, Math.ceil(timeoutMs / 1000));
  const merged = { ...FETCH_HEADERS, ...extraHeaders };
  const args = ['-sSL', '--compressed', '--max-time', String(sec), '--proxy', proxy];
  for (const [k, v] of Object.entries(merged)) {
    args.push('-H', `${k}: ${v}`);
  }
  args.push('-w', '\n__JH_META__:%{http_code}\t%{url_effective}', url);
  const { stdout } = await execFileAsync('/usr/bin/curl', args, {
    timeout: timeoutMs + 2500,
    maxBuffer: 8 * 1024 * 1024,
  });
  const marker = '\n__JH_META__:';
  const idx = stdout.lastIndexOf(marker);
  const metaRaw = idx >= 0 ? stdout.slice(idx + marker.length).trim() : '';
  const [statusStr, effectiveUrl] = metaRaw.split('\t');
  const status = Number(statusStr || 0);
  const text = idx >= 0 ? stdout.slice(0, idx) : stdout;
  return { ok: status >= 200 && status < 300, status, url: effectiveUrl || url, text };
}

async function fetchDirectWithRetry(url, timeoutMs, extraHeaders = {}) {
  const res = await fetch(url, {
    headers: { ...FETCH_HEADERS, ...extraHeaders },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status >= 500 || res.status === 429) {
    await new Promise((r) => setTimeout(r, 250));
    const retryRes = await fetch(url, {
      headers: { ...FETCH_HEADERS, ...extraHeaders },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const retryText = await retryRes.text();
    return { ok: retryRes.ok, status: retryRes.status, url: retryRes.url, text: retryText };
  }
  const text = await res.text();
  return { ok: res.ok, status: res.status, url: res.url, text };
}

async function fetchPayload(url, timeoutMs = 9000, extraHeaders = {}) {
  const proxy = await detectLocalProxy();
  const host = extractHostname(url);

  if (proxy && host && PROXY_FIRST_HOSTS_RE.test(host)) {
    try {
      const proxied = await curlViaProxy(url, timeoutMs, extraHeaders);
      if (proxied && proxied.status > 0) {
        if (proxied.status >= 500 || proxied.status === 429) {
          await new Promise((r) => setTimeout(r, 250));
          const retried = await curlViaProxy(url, timeoutMs, extraHeaders);
          if (retried && retried.status > 0) return retried;
        }
        return proxied;
      }
    } catch {
      // fall back to direct fetch if curl via proxy failed
    }
  }

  try {
    return await fetchDirectWithRetry(url, timeoutMs, extraHeaders);
  } catch (err) {
    if (proxy) {
      const proxied = await curlViaProxy(url, timeoutMs, extraHeaders);
      if (proxied && proxied.status > 0) return proxied;
      throw err;
    }
    await new Promise((r) => setTimeout(r, 250));
    return await fetchDirectWithRetry(url, timeoutMs, extraHeaders);
  }
}

export async function fetchSafe(url, timeoutMs = 9000, extraHeaders = {}) {
  try {
    return await fetchPayload(url, timeoutMs, extraHeaders);
  } catch (err) {
    return {
      ok: false,
      status: 0,
      url,
      text: '',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function fetchJson(url, timeoutMs = 9000) {
  const res = await fetchPayload(url, timeoutMs, {});
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return JSON.parse(res.text);
}

export async function fetchText(url, timeoutMs = 9000) {
  const res = await fetchPayload(url, timeoutMs, {});
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.text;
}

let cachedGhTokenPromise = null;
export async function getGhToken() {
  if (!cachedGhTokenPromise) {
    cachedGhTokenPromise = execFileAsync('gh', ['auth', 'token'], { timeout: 5000 })
      .then(({ stdout }) => stdout.trim())
      .catch(() => '');
  }
  return cachedGhTokenPromise;
}

export async function ghApiJson(endpoint, { timeoutMs = 12000, throwOnError = false } = {}) {
  const token = await getGhToken();
  const url = `https://api.github.com/${endpoint.replace(/^\/+/, '')}`;
  const headers = {
    'User-Agent': 'job-hunter-cli',
    Accept: 'application/vnd.github+json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetchPayload(url, timeoutMs, headers);
      if (!res.ok) {
        throw new Error(`GitHub API HTTP ${res.status} for ${endpoint}`);
      }
      return JSON.parse(res.text);
    } catch (err) {
      lastErr = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }
  if (throwOnError) throw lastErr;
  return null;
}

export async function runPool(items, concurrency, worker) {
  if (!items.length) return [];
  const results = new Array(items.length);
  let nextIdx = 0;
  async function runner() {
    while (nextIdx < items.length) {
      const cur = nextIdx;
      nextIdx += 1;
      results[cur] = await worker(items[cur], cur);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, runner));
  return results;
}

/**
 * Parse a Feishu Hire (jobs.feishu.cn) URL into { host, portalPath }.
 */
export function parseFeishuHirePortal(rawUrl) {
  const m = String(rawUrl ?? '').match(
    /^https?:\/\/([a-z0-9-]+\.jobs\.feishu\.cn)(?:\/([a-zA-Z0-9_-]+))?/i
  );
  if (!m?.[1]) return null;
  const host = m[1].toLowerCase();
  const seg = m[2] || '';
  const portalPath = !seg || seg.toLowerCase() === 'position' ? 'index' : seg;
  return { host, portalPath };
}

async function fetchWithRetryOnce(url, init, retryDelayMs = 300) {
  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetch(url, init());
      if ((res.status === 429 || res.status >= 500) && attempt < 2) {
        await new Promise((r) => setTimeout(r, retryDelayMs));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, retryDelayMs));
      }
    }
  }
  throw lastErr;
}

/**
 * Query open positions from a public Feishu Hire (*.jobs.feishu.cn) portal.
 */
export async function queryFeishuHireJobs({
  host,
  portalPath = 'index',
  keywords = ['前端', '全栈', 'Frontend', 'Flutter'],
  timeoutMs = 9000,
}) {
  const cleanHost = String(host).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const cleanPath = String(portalPath || 'index').replace(/^\/+|\/+$/g, '') || 'index';

  const csrfRes = await fetchWithRetryOnce(`https://${cleanHost}/api/v1/csrf/token`, () => ({
    method: 'POST',
    headers: {
      'User-Agent': FETCH_HEADERS['User-Agent'],
      'website-path': cleanPath,
    },
    signal: AbortSignal.timeout(timeoutMs),
  }));
  if (!csrfRes.ok) {
    throw new Error(`Feishu CSRF HTTP ${csrfRes.status} for ${cleanHost}`);
  }
  const cookies = (csrfRes.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]);
  const cookieHeader = cookies.join('; ');
  const csrfMatch = cookieHeader.match(/atsx-csrf-token=([^;]+)/);
  const csrf = csrfMatch?.[1] ? decodeURIComponent(csrfMatch[1]) : '';
  if (!csrf) {
    throw new Error(`Feishu CSRF token unavailable for ${cleanHost}`);
  }

  const jobMap = new Map();
  let totalCount = 0;

  const queryKeywordPage = async (kw, offset = 0) => {
    const res = await fetchWithRetryOnce(`https://${cleanHost}/api/v1/search/job/posts`, () => ({
      method: 'POST',
      headers: {
        'User-Agent': FETCH_HEADERS['User-Agent'],
        'Content-Type': 'application/json',
        'website-path': cleanPath,
        'x-csrf-token': csrf,
        Cookie: cookieHeader,
      },
      body: JSON.stringify({
        keyword: kw,
        limit: 30,
        offset,
        job_category_id_list: [],
        tag_id_list: [],
        location_code_list: [],
        subject_id_list: [],
        recruitment_id_list: [],
        portal_type: 2,
        job_function_id_list: [],
        storefront_id_list: [],
        portal_entrance: 1,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    }));
    if (!res.ok) {
      throw new Error(`Feishu jobs HTTP ${res.status} for ${cleanHost}`);
    }
    const payload = await res.json();
    if (payload?.code !== 0) {
      throw new Error(`Feishu jobs code=${payload?.code} for ${cleanHost}: ${payload?.message || ''}`);
    }
    return payload?.data || {};
  };

  const ingestPosts = (list) => {
    for (const j of list || []) {
      const id = String(j?.id || '');
      if (!id || jobMap.has(id)) continue;
      jobMap.set(id, {
        id,
        title: String(j.title || '').trim(),
        location:
          (Array.isArray(j.city_list) && j.city_list.length
            ? j.city_list.map((c) => c?.name).filter(Boolean).join(' / ')
            : j.city_info?.name) || '',
        url: `https://${cleanHost}/${cleanPath}/position/${id}/detail`,
        publishedAt: j.publish_time
          ? new Date(Number(j.publish_time)).toISOString().slice(0, 10)
          : getShanghaiDate(),
        description: stripHtml(`${j.description || ''}\n${j.requirement || ''}`),
      });
    }
  };

  const firstPages = await Promise.all(
    keywords.map(async (kw) => ({ kw, data: await queryKeywordPage(kw, 0) }))
  );

  const extraKeywords = [];
  for (const { kw, data } of firstPages) {
    const count = Number(data.count || 0);
    totalCount = Math.max(totalCount, count);
    const list = data.job_post_list || [];
    ingestPosts(list);
    if (list.length >= 30 && count > 30) {
      extraKeywords.push(kw);
    }
  }

  if (extraKeywords.length > 0) {
    const secondPages = await Promise.all(
      extraKeywords.map((kw) => queryKeywordPage(kw, 30).catch(() => ({})))
    );
    for (const data of secondPages) {
      ingestPosts(data.job_post_list || []);
    }
  }

  return {
    totalCount: Math.max(totalCount, jobMap.size),
    jobs: [...jobMap.values()],
  };
}

const LOCK_WAIT_SAB = new Int32Array(new SharedArrayBuffer(4));

function sleepSyncMs(ms) {
  Atomics.wait(LOCK_WAIT_SAB, 0, 0, ms);
}

function acquireFileLockSync(lockDir, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      fs.mkdirSync(lockDir);
      return;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      try {
        const stat = fs.statSync(lockDir);
        if (Date.now() - stat.mtimeMs > 15000) {
          fs.rmSync(lockDir, { recursive: true, force: true });
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for file lock: ${lockDir}`);
      }
      sleepSyncMs(15);
    }
  }
}

/**
 * Run a synchronous critical section guarded by an atomic directory lock.
 */
export function withFileLockSync(targetPath, fn, timeoutMs = 2000) {
  const resolved = path.resolve(targetPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const lockDir = `${resolved}.lock`;
  acquireFileLockSync(lockDir, timeoutMs);
  try {
    return fn();
  } finally {
    fs.rmSync(lockDir, { recursive: true, force: true });
  }
}

/**
 * Run an async critical section guarded by an atomic directory lock.
 */
export async function withFileLock(targetPath, fn, timeoutMs = 2000) {
  const resolved = path.resolve(targetPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const lockDir = `${resolved}.lock`;
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      fs.mkdirSync(lockDir);
      break;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      try {
        const stat = fs.statSync(lockDir);
        if (Date.now() - stat.mtimeMs > 15000) {
          fs.rmSync(lockDir, { recursive: true, force: true });
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for file lock: ${lockDir}`);
      }
      await new Promise((r) => setTimeout(r, 15));
    }
  }
  try {
    return await fn();
  } finally {
    fs.rmSync(lockDir, { recursive: true, force: true });
  }
}

/**
 * Atomically record a cron/script execution heartbeat for dead-man's switch monitoring.
 * Never throws so primary job-hunter scripts remain unaffected by disk edge cases.
 */
export function recordHeartbeat(event, meta = {}, heartbeatPath = DEFAULT_HEARTBEAT_PATH) {
  try {
    const targetPath = path.resolve(heartbeatPath);
    withFileLockSync(targetPath, () => {
      let data = {};
      if (fs.existsSync(targetPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
          if (parsed && typeof parsed === 'object') data = parsed;
        } catch {
          data = {};
        }
      }
      const nowIso = new Date().toISOString();
      data.updatedAt = nowIso;
      if (event === 'status') {
        data.lastStatusAt = nowIso;
        data.lastStatusMeta = meta;
      } else if (event === 'scan') {
        data.lastScanAt = nowIso;
        data.lastScanMeta = meta;
      } else if (event === 'ecosystem') {
        data.lastEcosystemAt = nowIso;
        data.lastEcosystemMeta = meta;
      }
      const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
      fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
      fs.renameSync(tmpPath, targetPath);
    });
  } catch {
    // ignore heartbeat write failures
  }
}

/**
 * Send a Markdown message to a Feishu user via lark-cli without throwing on CLI errors.
 */
export async function sendFeishuMarkdown({ markdown, userId, larkCliBin, dryRun = false }) {
  if (dryRun) {
    return { ok: true, dryRun: true, markdown };
  }
  if (!userId) {
    return { ok: false, error: 'Missing feishuUserId in config.json or JOB_HUNTER_FEISHU_USER' };
  }
  const bin = larkCliBin || 'lark-cli';
  const binDirs = [
    path.isAbsolute(bin) ? path.dirname(bin) : '',
    path.dirname(process.execPath),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    process.env.PATH || '',
  ].filter(Boolean);
  try {
    const { stdout } = await execFileAsync(
      bin,
      ['im', '+messages-send', '--as', 'bot', '--user-id', userId, '--markdown', markdown],
      {
        timeout: 15000,
        env: {
          ...process.env,
          PATH: [...new Set(binDirs)].join(':'),
          LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1',
          LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1',
        },
      }
    );
    try {
      return JSON.parse(stdout);
    } catch {
      return { ok: true, raw: stdout.trim() };
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Trim oversized log files while keeping the newest tail lines intact.
 */
export function rotateLogFile(logPath, maxBytes = 512 * 1024, keepBytes = 256 * 1024) {
  try {
    if (!logPath || !fs.existsSync(logPath)) return;
    const stat = fs.statSync(logPath);
    if (stat.size <= maxBytes) return;
    const fd = fs.openSync(logPath, 'r');
    try {
      const start = Math.max(0, stat.size - keepBytes);
      const buf = Buffer.alloc(stat.size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      let text = buf.toString('utf8');
      const firstNewline = text.indexOf('\n');
      if (firstNewline >= 0 && firstNewline < 512) {
        text = text.slice(firstNewline + 1);
      }
      const tmpPath = `${logPath}.tmp-${process.pid}-${Date.now()}`;
      fs.writeFileSync(tmpPath, text, 'utf8');
      fs.renameSync(tmpPath, logPath);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // ignore log rotation failures
  }
}
