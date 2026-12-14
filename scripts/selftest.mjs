#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  canonicalizeEmail,
  extractEmails,
  extractNotableInvestors,
  isAllowedPortalLocation,
  isPotentialEarlyCompany,
  NON_DEV_TITLE_RE,
  parseFeishuHirePortal,
  SPOKEN_ENGLISH_EXCLUDE_RE,
} from './shared.mjs';

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const LEDGER_BIN = path.join(SCRIPTS_DIR, 'ledger.mjs');
const WATCHDOG_BIN = path.join(SCRIPTS_DIR, 'watchdog.mjs');

function runCli(scriptPath, args, { expectFail = false } = {}) {
  try {
    const stdout = execFileSync(process.execPath, [scriptPath, ...args], {
      encoding: 'utf8',
    });
    assert.equal(expectFail, false, `Expected CLI failure but exited 0: ${args.join(' ')}`);
    return JSON.parse(stdout);
  } catch (err) {
    if (!expectFail) throw err;
    const raw = err.stdout?.toString?.() || '';
    return JSON.parse(raw);
  }
}

test('shared.mjs: parseFeishuHirePortal handles root and subpath URLs', () => {
  assert.deepEqual(parseFeishuHirePortal('https://minimax.jobs.feishu.cn/'), {
    host: 'minimax.jobs.feishu.cn',
    portalPath: 'index',
  });
  assert.deepEqual(parseFeishuHirePortal('https://vrfi1sk8a0.jobs.feishu.cn/index'), {
    host: 'vrfi1sk8a0.jobs.feishu.cn',
    portalPath: 'index',
  });
  assert.deepEqual(parseFeishuHirePortal('https://hongshan.jobs.feishu.cn/815299/position/123'), {
    host: 'hongshan.jobs.feishu.cn',
    portalPath: '815299',
  });
  assert.equal(parseFeishuHirePortal('https://example.com/careers'), null);
});

test('shared.mjs: isAllowedPortalLocation enforces SH/HZ + Remote and blocks non-target onsite cities', () => {
  assert.equal(isAllowedPortalLocation('Shanghai, China'), true);
  assert.equal(isAllowedPortalLocation('杭州 · 滨江区'), true);
  assert.equal(isAllowedPortalLocation('Remote - Worldwide'), true);
  assert.equal(isAllowedPortalLocation('Remote, Singapore'), true);
  assert.equal(isAllowedPortalLocation('Remote (US & APAC)'), true);
  assert.equal(isAllowedPortalLocation('Beijing, China'), false);
  assert.equal(isAllowedPortalLocation('Shenzhen, China'), false);
  assert.equal(isAllowedPortalLocation('Singapore'), false);
  assert.equal(isAllowedPortalLocation('Remote, Canada'), false);
  assert.equal(isAllowedPortalLocation('Remote - United States'), false);
  assert.equal(isAllowedPortalLocation('United States (Remote)'), false);
  assert.equal(isAllowedPortalLocation('Remote or Hybrid UK'), false);
  assert.equal(isAllowedPortalLocation('', { allowEmpty: false }), false);
  assert.equal(isAllowedPortalLocation('', { allowEmpty: true }), true);
});

test('shared.mjs: VC investor extraction respects word boundaries and filters mature giants', () => {
  assert.deepEqual(extractNotableInvestors('Frontend widget & bridge builder (Remote)'), []);
  assert.deepEqual(extractNotableInvestors('获顺为资本与HongShan红杉中国Pre-A轮投资'), [
    '顺为资本',
    '红杉中国',
  ]);
  assert.deepEqual(extractNotableInvestors('Backed by IDG Capital & ZhenFund 真格'), [
    'IDG',
    '真格基金',
  ]);
  assert.equal(isPotentialEarlyCompany('小米集团', '已上市'), false);
  assert.equal(isPotentialEarlyCompany('智谱AI', 'Pre-IPO'), false);
  assert.equal(isPotentialEarlyCompany('MiniMax 生态创业团队', '顺为资本 A轮 融资'), true);
});

test('shared.mjs: title, spoken-English, and obfuscated email filters work as expected', () => {
  assert.equal(NON_DEV_TITLE_RE.test('声学前端算法工程师'), true);
  assert.equal(NON_DEV_TITLE_RE.test('Senior Frontend Architect'), false);
  assert.equal(SPOKEN_ENGLISH_EXCLUDE_RE.test('Fluent spoken English required for daily calls'), true);
  assert.equal(SPOKEN_ENGLISH_EXCLUDE_RE.test('Async written English PRs, Chinese daily sync'), false);

  const b64 = Buffer.from('hr+test@startup.ai').toString('base64');
  const { emails } = extractEmails(`Contact us: ${b64}`);
  assert.deepEqual(emails, ['hr+test@startup.ai']);
  assert.equal(canonicalizeEmail('HR+feishu@Startup.AI'), 'hr@startup.ai');
});

test('ledger.mjs: check, record, cross-language role dedupe, contact dedupe, bidirectional blacklist, and quota', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-ledger-test-'));
  try {
    const ledgerPath = path.join(tmpDir, 'ledger.json');

    const status0 = runCli(LEDGER_BIN, ['status', '--ledger', ledgerPath]);
    assert.equal(status0.ok, true);
    assert.equal(status0.remainingQuota, 10);

    // Record MiniMax role in Chinese
    const rec1 = runCli(LEDGER_BIN, [
      'record',
      '--ledger',
      ledgerPath,
      '--company',
      'MiniMax (稀宇科技)',
      '--title',
      '资深前端工程师',
      '--contact',
      'jobs+web@minimax.io',
      '--url',
      'https://vrfi1sk8a0.jobs.feishu.cn/index/position/1001/detail',
      '--greeting',
      'WebAV/LeaferJS experience summary',
    ]);
    assert.equal(rec1.ok, true);
    assert.equal(rec1.sentTodayCount, 1);

    // Same jobKey blocked
    const dupJob = runCli(LEDGER_BIN, [
      'check',
      '--ledger',
      ledgerPath,
      '--company',
      'Another Name',
      '--title',
      'Other Role',
      '--url',
      'https://vrfi1sk8a0.jobs.feishu.cn/index/position/1001/detail',
    ]);
    assert.equal(dupJob.eligible, false);
    assert.equal(dupJob.reason, 'DUPLICATE_JOB');

    // Cross-language + company alias blocked even on different URL
    const dupBilingual = runCli(LEDGER_BIN, [
      'check',
      '--ledger',
      ledgerPath,
      '--company',
      'MiniMax',
      '--title',
      'Senior Frontend Engineer',
      '--contact',
      'other@minimax.io',
      '--url',
      'https://www.v2ex.com/t/999001',
    ]);
    assert.equal(dupBilingual.eligible, false);
    assert.equal(dupBilingual.reason, 'DUPLICATE_COMPANY_ROLE');

    // Same email (+tag normalized) & same role rejected even inside record()
    const dupRecordContact = runCli(
      LEDGER_BIN,
      [
        'record',
        '--ledger',
        ledgerPath,
        '--company',
        'Completely Different Alias',
        '--title',
        'Senior Frontend Engineer',
        '--contact',
        'jobs@minimax.io',
        '--url',
        'https://www.v2ex.com/t/999002',
        '--greeting',
        'Test duplicate contact',
      ],
      { expectFail: true }
    );
    assert.equal(dupRecordContact.ok, false);
    assert.match(dupRecordContact.error, /拒绝重复记账/);

    // Same company today but different role -> DUPLICATE_COMPANY_TODAY
    const dupToday = runCli(LEDGER_BIN, [
      'check',
      '--ledger',
      ledgerPath,
      '--company',
      'MiniMax',
      '--title',
      'AI Agent Fullstack Architect',
      '--contact',
      'ai@minimax.io',
      '--url',
      'https://www.v2ex.com/t/999003',
    ]);
    assert.equal(dupToday.eligible, false);
    assert.equal(dupToday.reason, 'DUPLICATE_COMPANY_TODAY');

    // Bidirectional blacklist check
    const blk = runCli(LEDGER_BIN, [
      'block',
      '--ledger',
      ledgerPath,
      '--company',
      '上海某外包科技有限公司',
      '--reason',
      '外包',
    ]);
    assert.equal(blk.ok, true);
    const blkShortHit = runCli(LEDGER_BIN, [
      'check',
      '--ledger',
      ledgerPath,
      '--company',
      '某外包科技',
      '--title',
      '前端工程师',
      '--url',
      'https://www.v2ex.com/t/999004',
    ]);
    assert.equal(blkShortHit.eligible, false);
    assert.equal(blkShortHit.reason, 'COMPANY_BLOCKED');

    // Generic stopword must NOT match blacklist in reverse
    const safeGeneric = runCli(LEDGER_BIN, [
      'check',
      '--ledger',
      ledgerPath,
      '--company',
      '上海',
      '--title',
      '前端工程师',
      '--url',
      'https://www.v2ex.com/t/999005',
    ]);
    assert.equal(safeGeneric.reason === 'COMPANY_BLOCKED', false);

    // Fill remaining quota to 10 companies and verify QUOTA_REACHED
    for (let i = 2; i <= 10; i += 1) {
      const r = runCli(LEDGER_BIN, [
        'record',
        '--ledger',
        ledgerPath,
        '--company',
        `StartupCo-${i}`,
        '--title',
        '前端架构师',
        '--contact',
        `hr${i}@startup${i}.dev`,
        '--url',
        `https://www.v2ex.com/t/88000${i}`,
        '--greeting',
        'Match summary',
      ]);
      assert.equal(r.ok, true);
    }
    const overQuota = runCli(LEDGER_BIN, [
      'check',
      '--ledger',
      ledgerPath,
      '--company',
      'StartupCo-11',
      '--title',
      '前端架构师',
      '--url',
      'https://www.v2ex.com/t/880011',
    ]);
    assert.equal(overQuota.eligible, false);
    assert.equal(overQuota.reason, 'QUOTA_REACHED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('watchdog.mjs: dry-run evaluates healthy, warning threshold (9 vs 10), and stale heartbeats', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-watchdog-test-'));
  try {
    const hbPath = path.join(tmpDir, 'heartbeat.json');
    const cfgPath = path.join(tmpDir, 'config.json');
    const nowIso = '2026-12-14T08:00:00.000Z'; // 16:00 Asia/Shanghai

    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        feishuUserId: 'ou_test',
        warningsAlertThreshold: 10,
        checkEmailHeartbeat: true,
      })
    );

    // 9 warnings -> below threshold 10 -> HEALTHY
    fs.writeFileSync(
      hbPath,
      JSON.stringify({
        lastStatusAt: '2026-12-14T07:30:00.000Z',
        lastScanAt: '2026-12-14T07:15:00.000Z',
        lastScanMeta: { warningsCount: 9 },
      })
    );
    const res9 = runCli(WATCHDOG_BIN, [
      '--heartbeat',
      hbPath,
      '--config',
      cfgPath,
      '--now',
      nowIso,
      '--dry-run',
    ]);
    assert.equal(res9.action, 'HEALTHY');

    // 10 warnings -> reaches threshold -> ALERT_SENT
    fs.writeFileSync(
      hbPath,
      JSON.stringify({
        lastStatusAt: '2026-12-14T07:30:00.000Z',
        lastScanAt: '2026-12-14T07:15:00.000Z',
        lastScanMeta: { warningsCount: 10 },
      })
    );
    const res10 = runCli(WATCHDOG_BIN, [
      '--heartbeat',
      hbPath,
      '--config',
      cfgPath,
      '--now',
      nowIso,
      '--dry-run',
    ]);
    assert.equal(res10.action, 'ALERT_SENT');
    assert.equal(res10.failureIssues.length, 1);

    // Stale scan & email heartbeat -> ALERT_SENT
    fs.writeFileSync(
      hbPath,
      JSON.stringify({
        lastStatusAt: '2026-12-14T02:00:00.000Z', // 6h old (>150m)
        lastScanAt: '2026-12-12T07:15:00.000Z', // 48h old (>20h)
        lastScanMeta: { warningsCount: 0 },
      })
    );
    const resStale = runCli(WATCHDOG_BIN, [
      '--heartbeat',
      hbPath,
      '--config',
      cfgPath,
      '--now',
      nowIso,
      '--dry-run',
    ]);
    assert.equal(resStale.action, 'ALERT_SENT');
    assert.equal(resStale.disconnectIssues.length, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
