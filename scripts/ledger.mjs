#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  canonicalizeEmail,
  DEFAULT_LEDGER_PATH,
  getShanghaiDate,
  recordHeartbeat,
  withFileLockSync,
} from './shared.mjs';

const DAILY_COMPANY_LIMIT = 10;
const GENERIC_COMPANY_STOPWORDS = new Set([
  '公司',
  '有限公司',
  '有限责任公司',
  '科技',
  '网络',
  '信息',
  '信息技术',
  '软件',
  '技术',
  '集团',
  '上海',
  '杭州',
  '中国',
  '咨询',
  '人力资源',
  '猎头',
  '远程',
  '团队',
]);

const IDENTITY_QUERY_KEYS = ['gh_jid', 'jobId', 'job_id', 'jid', 'positionId', 'id', 'token'];

export function normalizeJobKey(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new Error('缺少有效的职位链接 (--url)');
  }
  const trimmed = rawUrl.trim();
  const v2exMatch = trimmed.match(/v2ex\.com\/t\/(\d+)/i);
  if (v2exMatch?.[1]) {
    return `v2ex:${v2exMatch[1]}`;
  }
  const eleduckMatch = trimmed.match(/eleduck\.com\/posts\/([a-z0-9]+)/i);
  if (eleduckMatch?.[1]) {
    return `eleduck:${eleduckMatch[1].toLowerCase()}`;
  }
  const ghCommentMatch = trimmed.match(
    /github\.com\/([^/]+\/[^/]+)\/issues\/\d+#issuecomment-(\d+)/i
  );
  if (ghCommentMatch?.[1] && ghCommentMatch?.[2]) {
    return `gh_comment:${ghCommentMatch[1].toLowerCase()}:${ghCommentMatch[2]}`;
  }
  const ghIssueMatch = trimmed.match(/github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)/i);
  if (ghIssueMatch?.[1] && ghIssueMatch?.[2]) {
    return `gh_issue:${ghIssueMatch[1].toLowerCase()}:${ghIssueMatch[2]}`;
  }
  const rubyChinaMatch = trimmed.match(/ruby-china\.org\/topics\/(\d+)/i);
  if (rubyChinaMatch?.[1]) {
    return `rubychina:${rubyChinaMatch[1]}`;
  }
  const tgMatch = trimmed.match(/t\.me\/(?:s\/)?([a-z0-9_]+)\/(\d+)/i);
  if (tgMatch?.[1] && tgMatch?.[2]) {
    return `tg:${tgMatch[1].toLowerCase()}:${tgMatch[2]}`;
  }
  const hnMatch = trimmed.match(/news\.ycombinator\.com\/item\?id=(\d+)/i);
  if (hnMatch?.[1]) {
    return `hn:${hnMatch[1]}`;
  }
  const lbcMatch = trimmed.match(/learnblockchain\.cn\/job\/(\d+)/i);
  if (lbcMatch?.[1]) {
    return `learnblockchain:${lbcMatch[1]}`;
  }
  try {
    const parsed = new URL(trimmed);
    const base = `${parsed.hostname}${parsed.pathname}`.replace(/\/+$/, '').toLowerCase();
    for (const key of IDENTITY_QUERY_KEYS) {
      const val = parsed.searchParams.get(key)?.trim();
      if (val && !parsed.pathname.toLowerCase().includes(val.toLowerCase())) {
        return `${base}?${key.toLowerCase()}=${val.toLowerCase()}`;
      }
    }
    return base;
  } catch {
    return trimmed.split(/[?#]/)[0].trim().toLowerCase();
  }
}

function normalizeText(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function hasValidEntityLength(norm) {
  if (!norm) return false;
  const isPureAscii = /^[\x00-\x7F]+$/.test(norm);
  return isPureAscii ? norm.length >= 4 : norm.length >= 2;
}

export function normalizeCompanyBase(company) {
  return normalizeText(company)
    .replace(/（[^）]*）/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/(?:信息科技|网络科技|智能科技|数字科技|数字技术|科技)?(?:有限责任|股份)?(?:公司|集团)/g, ' ')
    .replace(/\b(?:inc\.?|ltd\.?|llc|corp\.?|co\.?|limited|pte\.?)\b/g, ' ')
    .replace(/[\s·\-—_.,，。|/]+/g, '')
    .trim();
}

function sameCompanyBase(compA, compB) {
  const baseA = normalizeCompanyBase(compA);
  const baseB = normalizeCompanyBase(compB);
  return hasValidEntityLength(baseA) && hasValidEntityLength(baseB) && baseA === baseB;
}

export function normalizeRoleCore(title) {
  return String(title ?? '')
    .toLowerCase()
    .replace(/[【】\[\]（）()|｜/／\-—·,，。:：]/g, ' ')
    .replace(/\bfront[\s-]?end\b|web前端|前端|\bfe\b/gi, ' frontend ')
    .replace(/\bfull[\s-]?stack\b|全栈/gi, ' fullstack ')
    .replace(/架构师|架构|\barchitect\b/gi, ' architect ')
    .replace(/跨端|移动端|\bmobile\b/gi, ' mobile ')
    .replace(
      /\b(?:senior|staff|principal|lead|junior|mid|software|engineer|developer|engineering|remote|fulltime|full-time)\b/g,
      ' '
    )
    .replace(/(?:高级|资深|中级|初级|首席|工程师|开发|研发|专员|岗位|诚聘|招聘|全职|全远程|远程)/g, ' ')
    .replace(/\s+/g, '')
    .trim();
}

export function isSameCompanyRole(existingRecord, companyKey, title, options = {}) {
  if (!existingRecord) return false;
  const sameCompanyKey = existingRecord.companyKey === companyKey;
  const sameBase =
    !existingRecord.isHeadhunter &&
    !options.isHeadhunter &&
    options.company &&
    sameCompanyBase(existingRecord.company, options.company);
  if (!sameCompanyKey && !sameBase) return false;

  const fullA = normalizeText(existingRecord.title);
  const fullB = normalizeText(title);
  if (!fullA || !fullB) return false;
  if (fullA === fullB) return true;

  const coreA = normalizeRoleCore(existingRecord.title);
  const coreB = normalizeRoleCore(title);
  if (!coreA || !coreB) return false;
  if (coreA === coreB) return true;

  const shorter = coreA.length <= coreB.length ? coreA : coreB;
  const hasCjk = /[\u4e00-\u9fa5]/.test(shorter);
  const minLen = hasCjk ? 2 : 5;
  if (shorter.length < minLen) return false;
  return coreA.includes(coreB) || coreB.includes(coreA);
}

function validateBlockableCompany(rawCompany) {
  const display = String(rawCompany ?? '').trim();
  const normalized = normalizeText(display);
  if (!normalized) {
    throw new Error('缺少要拉黑的公司/发帖方名称 (--company)');
  }
  if (GENERIC_COMPANY_STOPWORDS.has(normalized)) {
    throw new Error(`拒绝拉黑泛化词 "${display}"，请提供具体公司简称或发帖人 ID 以防误伤`);
  }
  if (!hasValidEntityLength(normalized)) {
    throw new Error(
      `名称 "${display}" 过短（中文至少 2 字，纯英文至少 4 个字符），拒绝加入黑名单以防误伤`
    );
  }
  return { display, normalized };
}

export function findMatchingBlockedCompany(rawCompany, blockedCompanies) {
  const normCompany = normalizeText(rawCompany);
  if (!normCompany || !Array.isArray(blockedCompanies)) {
    return null;
  }
  const canMatchReverse =
    !GENERIC_COMPANY_STOPWORDS.has(normCompany) && hasValidEntityLength(normCompany);
  return (
    blockedCompanies.find(
      (entry) =>
        normCompany === entry.normalized ||
        normCompany.includes(entry.normalized) ||
        (canMatchReverse && entry.normalized.includes(normCompany))
    ) ?? null
  );
}

function buildCompanyKey({ company, isHeadhunter, clientHint, title }) {
  const normCompany = normalizeText(company);
  if (!normCompany) {
    throw new Error('缺少有效的公司名称 (--company)');
  }
  if (isHeadhunter) {
    const target = normalizeText(clientHint || title || 'unknown-mandate');
    return `headhunter:${normCompany}:${target}`;
  }
  return `direct:${normCompany}`;
}

function readLedger(ledgerPath) {
  if (!fs.existsSync(ledgerPath)) {
    return {
      version: 2,
      records: [],
      blockedCompanies: [],
      notifiedReplies: [],
      notifiedPortals: [],
    };
  }
  const raw = fs.readFileSync(ledgerPath, 'utf8').trim();
  if (!raw) {
    return {
      version: 2,
      records: [],
      blockedCompanies: [],
      notifiedReplies: [],
      notifiedPortals: [],
    };
  }
  const parsed = JSON.parse(raw);
  if (!parsed || !Array.isArray(parsed.records)) {
    throw new Error(`账本文件格式损坏: ${ledgerPath}`);
  }
  if (!Array.isArray(parsed.blockedCompanies)) parsed.blockedCompanies = [];
  if (!Array.isArray(parsed.notifiedReplies)) parsed.notifiedReplies = [];
  if (!Array.isArray(parsed.notifiedPortals)) parsed.notifiedPortals = [];
  return parsed;
}

function writeLedgerAtomic(ledgerPath, data) {
  const dir = path.dirname(ledgerPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${ledgerPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, ledgerPath);
}

function summarizeToday(ledger, today) {
  const todayRecords = ledger.records.filter((item) => item.date === today);
  const uniqueCompaniesToday = new Set(todayRecords.map((item) => item.companyKey));
  const sentTodayCount = uniqueCompaniesToday.size;
  const remainingQuota = Math.max(0, DAILY_COMPANY_LIMIT - sentTodayCount);
  const trackedContacts = [
    ...new Set(
      ledger.records
        .map((item) => item.contact)
        .filter((v) => typeof v === 'string' && v.includes('@'))
        .map((v) => canonicalizeEmail(v))
    ),
  ];
  return {
    today,
    dailyLimit: DAILY_COMPANY_LIMIT,
    sentTodayCount,
    remainingQuota,
    todayRecords,
    totalHistoricalRecords: ledger.records.length,
    trackedContacts,
    notifiedReplyIds: ledger.notifiedReplies.map((r) => r.msgId),
    notifiedPortalKeys: ledger.notifiedPortals.map((p) => p.jobKey),
    blockedCompaniesCount: ledger.blockedCompanies.length,
    blockedCompanies: ledger.blockedCompanies,
  };
}

function cleanPreservedUrl(rawUrl) {
  const trimmed = rawUrl.trim();
  if (trimmed.includes('#issuecomment-')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    for (const key of IDENTITY_QUERY_KEYS) {
      if (parsed.searchParams.has(key)) return trimmed;
    }
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return trimmed.split(/[?#]/)[0];
  }
}

function printJson(payload, exitCode = 0) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  process.exitCode = exitCode;
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      ledger: { type: 'string', default: DEFAULT_LEDGER_PATH },
      company: { type: 'string' },
      title: { type: 'string' },
      salary: { type: 'string' },
      source: { type: 'string', default: 'v2ex/eleduck' },
      url: { type: 'string' },
      contact: { type: 'string' },
      greeting: { type: 'string' },
      reason: { type: 'string' },
      'msg-id': { type: 'string' },
      from: { type: 'string' },
      subject: { type: 'string' },
      'client-hint': { type: 'string' },
      headhunter: { type: 'boolean', default: false },
      remote: { type: 'boolean', default: false },
    },
  });

  const command = positionals[0];
  const ledgerPath = path.resolve(values.ledger);
  const ledger = readLedger(ledgerPath);
  const today = getShanghaiDate();
  const summary = summarizeToday(ledger, today);

  if (command === 'status') {
    recordHeartbeat('status', {
      today,
      sentTodayCount: summary.sentTodayCount,
      remainingQuota: summary.remainingQuota,
    });
    printJson({ ok: true, ledgerPath, ...summary });
    return;
  }

  if (command === 'mark-notified') {
    const msgId = values['msg-id']?.trim();
    if (!msgId) {
      throw new Error('标记已通知回复时必须提供邮件 ID (--msg-id)');
    }
    const result = withFileLockSync(ledgerPath, () => {
      const currentLedger = readLedger(ledgerPath);
      const existing = currentLedger.notifiedReplies.find((item) => item.msgId === msgId);
      if (existing) {
        return { ok: true, alreadyNotified: true, entry: existing };
      }
      const entry = {
        msgId,
        from: values.from?.trim() || 'unknown',
        subject: values.subject?.trim() || '',
        notifiedAt: new Date().toISOString(),
      };
      currentLedger.notifiedReplies.push(entry);
      writeLedgerAtomic(ledgerPath, currentLedger);
      return {
        ok: true,
        alreadyNotified: false,
        entry,
        totalNotified: currentLedger.notifiedReplies.length,
      };
    });
    printJson(result);
    return;
  }

  if (command === 'mark-portal-notified') {
    if (!values.url) {
      throw new Error('标记已通知官网雷达岗位时必须提供链接 (--url)');
    }
    const jobKey = normalizeJobKey(values.url);
    const result = withFileLockSync(ledgerPath, () => {
      const currentLedger = readLedger(ledgerPath);
      const existing = currentLedger.notifiedPortals.find((item) => item.jobKey === jobKey);
      if (existing) {
        return { ok: true, alreadyNotified: true, entry: existing };
      }
      const entry = {
        jobKey,
        source: values.source?.trim() || 'portal',
        company: values.company?.trim() || '',
        title: values.title?.trim() || '',
        url: values.url.trim(),
        notifiedAt: new Date().toISOString(),
      };
      currentLedger.notifiedPortals.push(entry);
      writeLedgerAtomic(ledgerPath, currentLedger);
      return {
        ok: true,
        alreadyNotified: false,
        entry,
        totalNotifiedPortals: currentLedger.notifiedPortals.length,
      };
    });
    printJson(result);
    return;
  }

  if (command === 'block') {
    const { display, normalized } = validateBlockableCompany(values.company);
    const result = withFileLockSync(ledgerPath, () => {
      const currentLedger = readLedger(ledgerPath);
      const existing = currentLedger.blockedCompanies.find((item) => item.normalized === normalized);
      if (existing) {
        return {
          ok: true,
          alreadyBlocked: true,
          entry: existing,
          blockedCompaniesCount: currentLedger.blockedCompanies.length,
        };
      }
      const entry = {
        company: display,
        normalized,
        reason: values.reason?.trim() || '用户手动拉黑 / 已明确不合适',
        blockedAt: new Date().toISOString(),
      };
      currentLedger.blockedCompanies.push(entry);
      writeLedgerAtomic(ledgerPath, currentLedger);
      return {
        ok: true,
        alreadyBlocked: false,
        entry,
        blockedCompaniesCount: currentLedger.blockedCompanies.length,
      };
    });
    printJson(result);
    return;
  }

  if (command === 'unblock') {
    const targetNorm = normalizeText(values.company);
    if (!targetNorm) {
      throw new Error('缺少要移除黑名单的公司名称 (--company)');
    }
    const result = withFileLockSync(ledgerPath, () => {
      const currentLedger = readLedger(ledgerPath);
      const beforeCount = currentLedger.blockedCompanies.length;
      currentLedger.blockedCompanies = currentLedger.blockedCompanies.filter(
        (item) => item.normalized !== targetNorm
      );
      const removed = beforeCount !== currentLedger.blockedCompanies.length;
      if (removed) {
        writeLedgerAtomic(ledgerPath, currentLedger);
      }
      return {
        ok: true,
        removed,
        blockedCompaniesCount: currentLedger.blockedCompanies.length,
      };
    });
    printJson(result);
    return;
  }

  if (command === 'check') {
    const jobKey = normalizeJobKey(values.url);
    const companyKey = buildCompanyKey({
      company: values.company,
      isHeadhunter: values.headhunter,
      clientHint: values['client-hint'],
      title: values.title,
    });

    const blockedHit =
      findMatchingBlockedCompany(values.company, ledger.blockedCompanies) ||
      (values['client-hint']
        ? findMatchingBlockedCompany(values['client-hint'], ledger.blockedCompanies)
        : null);
    if (blockedHit) {
      printJson({
        ok: false,
        eligible: false,
        reason: 'COMPANY_BLOCKED',
        message: `命中本地动态黑名单（${blockedHit.company}：${blockedHit.reason}），永久跳过`,
        blockedEntry: blockedHit,
        remainingQuota: summary.remainingQuota,
      });
      return;
    }

    const duplicateJob = ledger.records.find((item) => item.jobKey === jobKey);
    if (duplicateJob) {
      printJson({
        ok: false,
        eligible: false,
        reason: 'DUPLICATE_JOB',
        message: `该帖子已于 ${duplicateJob.date} 投递过，跳过重复发送`,
        existingRecord: duplicateJob,
        remainingQuota: summary.remainingQuota,
      });
      return;
    }

    if (values.title?.trim()) {
      const duplicateRole = ledger.records.find((item) =>
        isSameCompanyRole(item, companyKey, values.title, {
          company: values.company,
          isHeadhunter: values.headhunter,
        })
      );
      if (duplicateRole) {
        printJson({
          ok: false,
          eligible: false,
          reason: 'DUPLICATE_COMPANY_ROLE',
          message: `同公司同岗位（${values.company} · ${duplicateRole.title}）已于 ${duplicateRole.date} 投递过，永久跳过重复发送`,
          existingRecord: duplicateRole,
          remainingQuota: summary.remainingQuota,
        });
        return;
      }
    }

    const normContact = values.contact?.includes('@') ? canonicalizeEmail(values.contact) : '';
    if (!values.headhunter && normContact) {
      const duplicateContact = ledger.records.find(
        (item) =>
          !item.isHeadhunter &&
          item.contact?.includes('@') &&
          canonicalizeEmail(item.contact) === normContact &&
          (!values.title?.trim() ||
            isSameCompanyRole(item, item.companyKey, values.title, {
              company: item.company,
              isHeadhunter: item.isHeadhunter,
            }))
      );
      if (duplicateContact) {
        printJson({
          ok: false,
          eligible: false,
          reason: 'DUPLICATE_CONTACT_ROLE',
          message: `该直投邮箱（${normContact}）对应岗位已于 ${duplicateContact.date} 投递过，跳过重复发送`,
          existingRecord: duplicateContact,
          remainingQuota: summary.remainingQuota,
        });
        return;
      }
    }

    const duplicateCompanyToday = summary.todayRecords.find(
      (item) =>
        item.companyKey === companyKey ||
        (!values.headhunter && !item.isHeadhunter && sameCompanyBase(item.company, values.company))
    );
    if (duplicateCompanyToday) {
      printJson({
        ok: false,
        eligible: false,
        reason: 'DUPLICATE_COMPANY_TODAY',
        message: `今日已向该公司（${values.company}）投递过，单日同公司不重复发`,
        existingRecord: duplicateCompanyToday,
        remainingQuota: summary.remainingQuota,
      });
      return;
    }

    if (summary.remainingQuota <= 0) {
      printJson({
        ok: false,
        eligible: false,
        reason: 'QUOTA_REACHED',
        message: `今日已达 ${DAILY_COMPANY_LIMIT} 家公司上限，停止新增投递`,
        remainingQuota: 0,
      });
      return;
    }

    const priorCompanyRecord = !values.headhunter
      ? ledger.records.find(
          (item) =>
            item.companyKey === companyKey ||
            (!item.isHeadhunter && sameCompanyBase(item.company, values.company))
        )
      : null;

    printJson({
      ok: true,
      eligible: true,
      jobKey,
      companyKey,
      remainingQuota: summary.remainingQuota,
      priorCompanyContactedDate: priorCompanyRecord?.date ?? null,
    });
    return;
  }

  if (command === 'record') {
    if (!values.title?.trim()) {
      throw new Error('记录投递时必须提供岗位名称 (--title)');
    }
    if (!values.greeting?.trim()) {
      throw new Error('记录投递时必须提供实际发送的自荐摘要/正文 (--greeting)');
    }

    const jobKey = normalizeJobKey(values.url);
    const companyKey = buildCompanyKey({
      company: values.company,
      isHeadhunter: values.headhunter,
      clientHint: values['client-hint'],
      title: values.title,
    });
    const normContact = values.contact?.includes('@') ? canonicalizeEmail(values.contact) : '';

    const result = withFileLockSync(ledgerPath, () => {
      const currentLedger = readLedger(ledgerPath);
      const currentSummary = summarizeToday(currentLedger, today);

      const blockedHit =
        findMatchingBlockedCompany(values.company, currentLedger.blockedCompanies) ||
        (values['client-hint']
          ? findMatchingBlockedCompany(values['client-hint'], currentLedger.blockedCompanies)
          : null);
      if (blockedHit) {
        throw new Error(`拒绝记账：公司命中黑名单 (${blockedHit.company})`);
      }

      if (currentLedger.records.some((item) => item.jobKey === jobKey)) {
        throw new Error(`拒绝重复记账：帖子 ${jobKey} 已存在于历史账本中`);
      }
      const duplicateRole = currentLedger.records.find((item) =>
        isSameCompanyRole(item, companyKey, values.title, {
          company: values.company,
          isHeadhunter: values.headhunter,
        })
      );
      if (duplicateRole) {
        throw new Error(
          `拒绝重复记账：同公司同岗位（${values.company} · ${duplicateRole.title}）已于 ${duplicateRole.date} 投递过`
        );
      }
      if (!values.headhunter && normContact) {
        const duplicateContact = currentLedger.records.find(
          (item) =>
            !item.isHeadhunter &&
            item.contact?.includes('@') &&
            canonicalizeEmail(item.contact) === normContact &&
            isSameCompanyRole(item, item.companyKey, values.title, {
              company: item.company,
              isHeadhunter: item.isHeadhunter,
            })
        );
        if (duplicateContact) {
          throw new Error(
            `拒绝重复记账：该直投邮箱（${normContact}）对应岗位（${duplicateContact.title}）已于 ${duplicateContact.date} 投递过`
          );
        }
      }
      if (
        currentSummary.todayRecords.some(
          (item) =>
            item.companyKey === companyKey ||
            (!values.headhunter &&
              !item.isHeadhunter &&
              sameCompanyBase(item.company, values.company))
        )
      ) {
        throw new Error(`拒绝重复记账：今日已记录过公司 ${values.company}`);
      }
      if (currentSummary.remainingQuota <= 0) {
        throw new Error(`拒绝记账：今日 ${DAILY_COMPANY_LIMIT} 家配额已用尽`);
      }

      const newRecord = {
        id: `${today}_${String(currentSummary.todayRecords.length + 1).padStart(2, '0')}`,
        date: today,
        sentAt: new Date().toISOString(),
        source: values.source?.trim() || 'v2ex/eleduck',
        company: values.company.trim(),
        companyKey,
        isHeadhunter: Boolean(values.headhunter),
        clientHint: values['client-hint']?.trim() || null,
        title: values.title.trim(),
        salary: values.salary?.trim() || '未知',
        isRemote: Boolean(values.remote),
        contact: values.contact?.trim() || null,
        url: cleanPreservedUrl(values.url),
        jobKey,
        greeting: values.greeting.trim(),
      };

      currentLedger.records.push(newRecord);
      writeLedgerAtomic(ledgerPath, currentLedger);

      const updatedSummary = summarizeToday(currentLedger, today);
      return {
        ok: true,
        recorded: newRecord,
        sentTodayCount: updatedSummary.sentTodayCount,
        remainingQuota: updatedSummary.remainingQuota,
      };
    });

    printJson(result);
    return;
  }

  throw new Error(
    '未知子命令。用法: node ledger.mjs <status | check | record | mark-notified | mark-portal-notified | block | unblock>'
  );
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isDirectRun) {
  try {
    main();
  } catch (error) {
    printJson(
      {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      },
      1
    );
  }
}
