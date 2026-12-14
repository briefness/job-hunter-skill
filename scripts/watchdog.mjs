#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  DEFAULT_CONFIG_PATH,
  DEFAULT_HEARTBEAT_PATH,
  readConfigSafe,
  resolveLarkCliBin,
  rotateLogFile,
  sendFeishuMarkdown,
  TIMEZONE,
} from './shared.mjs';

const STATUS_STALE_MINUTES = 150;
const SCAN_STALE_HOURS = 20;
const ALERT_COOLDOWN_MINUTES = 360;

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

function getShanghaiClock(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = (t) => Number(parts.find((p) => p.type === t)?.value || 0);
  const hour = get('hour');
  const minute = get('minute');
  return {
    hour,
    minute,
    totalMinutes: hour * 60 + minute,
    formatted: `${get('year')}-${String(get('month')).padStart(2, '0')}-${String(get('day')).padStart(2, '0')} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

function formatShanghaiIso(isoStr) {
  if (!isoStr) return '从未记录';
  const ms = Date.parse(isoStr);
  if (Number.isNaN(ms)) return isoStr;
  return getShanghaiClock(new Date(ms)).formatted;
}

function minutesSince(isoStr, nowMs) {
  if (!isoStr) return Infinity;
  const ms = Date.parse(isoStr);
  if (Number.isNaN(ms)) return Infinity;
  return Math.max(0, Math.round((nowMs - ms) / 60000));
}

function resolveBooleanEnvOrConfig(envVal, configVal, defaultVal) {
  if (envVal !== undefined && envVal !== '') {
    return !['0', 'false', 'no'].includes(envVal.trim().toLowerCase());
  }
  if (typeof configVal === 'boolean') return configVal;
  return defaultVal;
}

async function main() {
  const { values } = parseArgs({
    options: {
      heartbeat: { type: 'string', default: DEFAULT_HEARTBEAT_PATH },
      config: { type: 'string', default: DEFAULT_CONFIG_PATH },
      'log-file': { type: 'string' },
      now: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      'force-alert': { type: 'boolean', default: false },
    },
  });

  const heartbeatPath = path.resolve(values.heartbeat);
  const statePath = path.join(path.dirname(heartbeatPath), 'watchdog-state.json');
  const logPath = values['log-file']
    ? path.resolve(values['log-file'])
    : path.join(path.dirname(heartbeatPath), 'watchdog.log');
  rotateLogFile(logPath);

  const config = readConfigSafe(path.resolve(values.config));
  const feishuUserId =
    process.env.JOB_HUNTER_FEISHU_USER?.trim() ||
    (typeof config.feishuUserId === 'string' ? config.feishuUserId.trim() : '');
  const larkCliBin = resolveLarkCliBin(config);
  const warningsThreshold = Math.max(
    1,
    Number(process.env.JOB_HUNTER_WARNINGS_THRESHOLD || config.warningsAlertThreshold || 10)
  );
  const checkEmailHeartbeat = resolveBooleanEnvOrConfig(
    process.env.JOB_HUNTER_CHECK_EMAIL_HEARTBEAT,
    config.checkEmailHeartbeat,
    true
  );

  const dryRun = Boolean(values['dry-run']);
  const forceAlert = Boolean(values['force-alert']);

  const now = values.now ? new Date(values.now) : new Date();
  const nowMs = now.getTime();
  const clock = getShanghaiClock(now);
  const inActiveWindow = clock.totalMinutes >= 9 * 60 + 30 && clock.totalMinutes <= 21 * 60 + 30;

  if (!inActiveWindow && !forceAlert) {
    process.stdout.write(
      `${JSON.stringify({ ok: true, skipped: 'OUTSIDE_ACTIVE_HOURS', clock: clock.formatted }, null, 2)}\n`
    );
    return;
  }

  const hb = readJsonSafe(heartbeatPath);
  const state = readJsonSafe(statePath);

  const statusAgeMin = minutesSince(hb.lastStatusAt, nowMs);
  const scanAgeMin = minutesSince(hb.lastScanAt, nowMs);
  const scanAgeHours = Number.isFinite(scanAgeMin) ? Number((scanAgeMin / 60).toFixed(1)) : Infinity;

  const disconnectIssues = [];
  if (checkEmailHeartbeat && clock.totalMinutes >= 10 * 60 + 30 && statusAgeMin > STATUS_STALE_MINUTES) {
    disconnectIssues.push(
      `整点邮箱监控已超时未心跳（上次运行：${formatShanghaiIso(hb.lastStatusAt)}，距今 ${Number.isFinite(statusAgeMin) ? `${statusAgeMin} 分钟` : '无记录'}）`
    );
  }
  if (scanAgeMin > SCAN_STALE_HOURS * 60) {
    disconnectIssues.push(
      `每日双轨抓岗任务已超时未心跳（上次扫描：${formatShanghaiIso(hb.lastScanAt)}，距今 ${Number.isFinite(scanAgeHours) ? `${scanAgeHours} 小时` : '无记录'}）`
    );
  }

  const failureIssues = [];
  if (
    Number(hb.lastScanMeta?.warningsCount || 0) >= warningsThreshold &&
    hb.lastScanAt &&
    hb.lastScanAt !== state.lastFailureAlertedScanAt
  ) {
    failureIssues.push(
      `最近一次双轨抓岗出现 ${hb.lastScanMeta.warningsCount} 条接口告警（阈值 ${warningsThreshold}，时间：${formatShanghaiIso(hb.lastScanAt)}）`
    );
  }
  if (
    typeof hb.lastEcosystemMeta?.reachableRatePct === 'number' &&
    hb.lastEcosystemMeta.reachableRatePct < 40 &&
    hb.lastEcosystemAt &&
    hb.lastEcosystemAt !== state.lastFailureAlertedEcoAt
  ) {
    failureIssues.push(
      `最近一次生态官网探测可达率仅 ${hb.lastEcosystemMeta.reachableRatePct}%（时间：${formatShanghaiIso(hb.lastEcosystemAt)}），请检查本地代理`
    );
  }

  const cooldownAgeMin = minutesSince(state.lastDisconnectAlertAt, nowMs);
  const shouldSendDisconnect =
    forceAlert || (disconnectIssues.length > 0 && cooldownAgeMin >= ALERT_COOLDOWN_MINUTES);
  const shouldSendFailure = failureIssues.length > 0;

  let action = 'HEALTHY';
  let sendResult = null;

  if (shouldSendDisconnect || shouldSendFailure) {
    const lines = [
      '## ⚠️ job-hunter 常驻定时任务异常告警',
      '',
      `- **检测时间**：${clock.formatted}（Asia/Shanghai）`,
      ...(checkEmailHeartbeat
        ? [`- **整点邮箱监控最后心跳**：${formatShanghaiIso(hb.lastStatusAt)}`]
        : []),
      `- **双轨抓岗最后心跳**：${formatShanghaiIso(hb.lastScanAt)}`,
      '',
      '### 检测到的问题',
      ...disconnectIssues.map((x) => `- 🔴 ${x}`),
      ...failureIssues.map((x) => `- 🟠 ${x}`),
      ...(forceAlert && !disconnectIssues.length && !failureIssues.length
        ? ['- 🧪 本次为 `--force-alert` 测试告警']
        : []),
      '',
      '### 建议处理',
      '- 若提示常驻任务断开：检查本机 `launchd`（`auto-push.mjs`）或会话内定时任务是否需要重启；',
      '- 若提示接口/可达率异常：检查本地代理节点或网络连通性。',
    ];
    sendResult = await sendFeishuMarkdown({
      markdown: lines.join('\n'),
      userId: feishuUserId,
      larkCliBin,
      dryRun,
    });
    const delivered = Boolean(sendResult && sendResult.ok !== false);
    action = delivered ? 'ALERT_SENT' : 'ALERT_SEND_FAILED';

    if (!dryRun && !forceAlert && delivered) {
      if (disconnectIssues.length > 0) {
        state.inAlertState = true;
        state.lastDisconnectAlertAt = now.toISOString();
      }
      if (Number(hb.lastScanMeta?.warningsCount || 0) >= warningsThreshold && hb.lastScanAt) {
        state.lastFailureAlertedScanAt = hb.lastScanAt;
      }
      if (
        typeof hb.lastEcosystemMeta?.reachableRatePct === 'number' &&
        hb.lastEcosystemMeta.reachableRatePct < 40 &&
        hb.lastEcosystemAt
      ) {
        state.lastFailureAlertedEcoAt = hb.lastEcosystemAt;
      }
      writeJsonAtomic(statePath, state);
    }
  } else if (disconnectIssues.length > 0) {
    action = 'COOLDOWN_SUPPRESSED';
  } else if (state.inAlertState === true) {
    const recoveryMd = [
      '## ✅ job-hunter 常驻定时任务已恢复运行',
      '',
      `- **恢复检测时间**：${clock.formatted}（Asia/Shanghai）`,
      ...(checkEmailHeartbeat
        ? [`- **整点邮箱监控心跳**：${formatShanghaiIso(hb.lastStatusAt)}`]
        : []),
      `- **双轨抓岗心跳**：${formatShanghaiIso(hb.lastScanAt)}`,
    ].join('\n');
    sendResult = await sendFeishuMarkdown({
      markdown: recoveryMd,
      userId: feishuUserId,
      larkCliBin,
      dryRun,
    });
    const delivered = Boolean(sendResult && sendResult.ok !== false);
    action = delivered ? 'RECOVERY_SENT' : 'RECOVERY_SEND_FAILED';
    if (!dryRun && delivered) {
      state.inAlertState = false;
      state.lastRecoveredAt = now.toISOString();
      writeJsonAtomic(statePath, state);
    }
  }

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        action,
        dryRun,
        clock: clock.formatted,
        statusAgeMin: Number.isFinite(statusAgeMin) ? statusAgeMin : null,
        scanAgeHours: Number.isFinite(scanAgeHours) ? scanAgeHours : null,
        disconnectIssues,
        failureIssues,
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
