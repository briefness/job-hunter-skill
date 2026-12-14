#!/usr/bin/env node
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import {
  DEFAULT_CONFIG_PATH,
  DEFAULT_LEDGER_PATH,
  getShanghaiDate,
  readConfigSafe,
  resolveLarkCliBin,
  rotateLogFile,
  sendFeishuMarkdown,
  TIMEZONE,
} from './shared.mjs';

const execFileAsync = promisify(execFile);
const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const MAX_TRACKED_CANDIDATE_KEYS = 500;

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeJsonAtomic(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function getShanghaiHour(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIMEZONE,
    hour: '2-digit',
    hour12: false,
  }).formatToParts(now);
  return Number(parts.find((p) => p.type === 'hour')?.value || 0);
}

function formatFeishuDigest({ today, scanResult, newPortals, newCandidates }) {
  const s = scanResult.stats || {};
  const lines = [
    `## 🤖 job-hunter 定时全源巡检日报 (${today})`,
    '',
    `- **扫描总览**：社区与TG精选 \`${s.candidatesCount ?? 0}\` 条 | 官方ATS \`${s.atsJobsScanned ?? 0}\` 岗 + 国际远程 \`${s.globalPortalJobsScanned ?? 0}\` 岗 | 今日剩余直投配额 \`${scanResult.remainingQuota ?? 10}/10\``,
  ];

  if (Array.isArray(scanResult.warnings) && scanResult.warnings.length > 0) {
    lines.push(`- **接口告警**：\`${scanResult.warnings.length}\` 条（${scanResult.warnings.slice(0, 3).join('；')}）`);
  }

  if (newPortals.length > 0) {
    lines.push('', `### 🎯 新增官网 / 国际远程直达岗（${newPortals.length} 条）`);
    for (const p of newPortals.slice(0, 12)) {
      const meta = [p.location, p.salary, p.publishedAt].filter(Boolean).join(' · ');
      lines.push(`- **${p.company}** — [${p.title}](${p.url})${meta ? `（${meta}）` : ''}`);
    }
    if (newPortals.length > 12) {
      lines.push(`- *其余 ${newPortals.length - 12} 条请在 Agent 对话中执行 \`scan-jobs.mjs\` 查看完整列表*`);
    }
  }

  if (newCandidates.length > 0) {
    lines.push('', `### 📬 新增社区直投 / ⚠️ 待判断线索（${newCandidates.length} 条）`);
    for (const c of newCandidates.slice(0, 10)) {
      const vcTag = c.notableInvestors?.length ? ` 🌟[${c.notableInvestors.join('/')}]` : '';
      const contactHint = c.contacts?.emails?.length
        ? `邮箱: \`${c.contacts.emails[0]}\``
        : c.contacts?.telegrams?.length
          ? `TG: ${c.contacts.telegrams[0]}`
          : '无直投邮箱';
      lines.push(`- [${c.source}] **${c.title}**${vcTag}（${contactHint} · [原帖](${c.url})）`);
    }
    if (newCandidates.length > 10) {
      lines.push(`- *其余 ${newCandidates.length - 10} 条请唤醒 Agent 复审并自动投递*`);
    }
  }

  if (newPortals.length === 0 && newCandidates.length === 0) {
    lines.push('', '- 今日暂无新增未推送的命中岗位（每日例行心跳确认运行正常）。');
  }

  return lines.join('\n');
}

async function markPortalNotified(ledgerScriptPath, ledgerPath, entry) {
  await execFileAsync(
    process.execPath,
    [
      ledgerScriptPath,
      'mark-portal-notified',
      '--ledger',
      ledgerPath,
      '--source',
      entry.source || 'portal',
      '--company',
      entry.company || '',
      '--title',
      entry.title || '',
      '--url',
      entry.url,
    ],
    { timeout: 10000 }
  );
}

async function main() {
  const { values } = parseArgs({
    options: {
      days: { type: 'string', default: '10' },
      'eleduck-pages': { type: 'string', default: '3' },
      ledger: { type: 'string', default: DEFAULT_LEDGER_PATH },
      config: { type: 'string', default: DEFAULT_CONFIG_PATH },
      'log-file': { type: 'string' },
      briefing: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
    },
  });

  const ledgerPath = path.resolve(values.ledger);
  const stateDir = path.dirname(ledgerPath);
  const statePath = path.join(stateDir, 'auto-push-state.json');
  const logPath = values['log-file']
    ? path.resolve(values['log-file'])
    : path.join(stateDir, 'auto-push.log');
  rotateLogFile(logPath);

  const config = readConfigSafe(path.resolve(values.config));
  const feishuUserId =
    process.env.JOB_HUNTER_FEISHU_USER?.trim() ||
    (typeof config.feishuUserId === 'string' ? config.feishuUserId.trim() : '');
  const larkCliBin = resolveLarkCliBin(config);
  const dryRun = Boolean(values['dry-run']);

  const scanScriptPath = path.join(SCRIPTS_DIR, 'scan-jobs.mjs');
  const ledgerScriptPath = path.join(SCRIPTS_DIR, 'ledger.mjs');

  const { stdout: scanStdout } = await execFileAsync(
    process.execPath,
    [
      scanScriptPath,
      '--days',
      values.days,
      '--eleduck-pages',
      values['eleduck-pages'],
      '--ledger',
      ledgerPath,
    ],
    { timeout: 120000, maxBuffer: 16 * 1024 * 1024 }
  );
  const scanResult = JSON.parse(scanStdout);
  if (!scanResult?.ok) {
    throw new Error(scanResult?.error || 'scan-jobs.mjs returned ok=false');
  }

  const state = readJsonSafe(statePath);
  const trackedKeys = Array.isArray(state.notifiedCandidateKeys) ? state.notifiedCandidateKeys : [];
  const trackedSet = new Set(trackedKeys);

  const newPortals = Array.isArray(scanResult.portalRadar) ? scanResult.portalRadar : [];
  const newCandidates = (Array.isArray(scanResult.candidates) ? scanResult.candidates : []).filter(
    (c) => c.jobKey && !trackedSet.has(c.jobKey)
  );

  const today = scanResult.today || getShanghaiDate();
  const shanghaiHour = getShanghaiHour();
  const shouldBrief = Boolean(values.briefing) || (shanghaiHour >= 15 && state.lastBriefingDate !== today);
  const shouldNotify = newPortals.length > 0 || newCandidates.length > 0 || shouldBrief;

  let action = 'NO_NEW_HITS';
  let sendResult = null;
  let markedPortalsCount = 0;

  if (shouldNotify) {
    const markdown = formatFeishuDigest({ today, scanResult, newPortals, newCandidates });
    sendResult = await sendFeishuMarkdown({
      markdown,
      userId: feishuUserId,
      larkCliBin,
      dryRun,
    });
    const delivered = Boolean(sendResult && sendResult.ok !== false);
    action = delivered ? 'DIGEST_SENT' : 'DIGEST_SEND_FAILED';

    if (!dryRun && delivered) {
      for (const p of newPortals.slice(0, 12)) {
        await markPortalNotified(ledgerScriptPath, ledgerPath, p).catch(() => {});
        markedPortalsCount += 1;
      }
      for (const c of newCandidates.slice(0, 10)) {
        if (!c.contacts?.emails?.length) {
          await markPortalNotified(ledgerScriptPath, ledgerPath, {
            source: c.source,
            company: c.author || '',
            title: c.title || '',
            url: c.url,
          }).catch(() => {});
        }
        trackedSet.add(c.jobKey);
      }
      state.notifiedCandidateKeys = [...trackedSet].slice(-MAX_TRACKED_CANDIDATE_KEYS);
      if (shouldBrief) {
        state.lastBriefingDate = today;
      }
      state.lastRunAt = new Date().toISOString();
      writeJsonAtomic(statePath, state);
    }
  }

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        action,
        dryRun,
        today,
        newPortalsCount: newPortals.length,
        newCandidatesCount: newCandidates.length,
        markedPortalsCount,
        warningsCount: Array.isArray(scanResult.warnings) ? scanResult.warnings.length : 0,
        sendResult,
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
