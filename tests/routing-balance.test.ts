import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import {
  balanceReport,
  diffTables,
  formatBalanceReport,
  loadTable,
  parseBalanceLog,
  validateTable,
} from '../tools/agents/skills/multi-agent-planning/scripts/routing.ts';
import type { BalanceLogEntry, Table } from '../tools/agents/skills/multi-agent-planning/scripts/routing.ts';

const ROOT = join(import.meta.dirname, '..');
const ROUTING_SCRIPT = join(ROOT, 'tools/agents/skills/multi-agent-planning/scripts/routing.ts');
const T = loadTable();
const clone = (): Table => JSON.parse(JSON.stringify(T));
const TODAY = new Date('2026-12-13T18:00:00Z');

test('idle Claude on day 5 flags UNDER', () => {
  const log: BalanceLogEntry[] = [
    { at: '2026-12-13T17:00:00Z', pool: 'Claude', sub_pool: null, window: 'week', used_pct: 22, reached: false, resets_at: null, week_day: 5, status: 'read', source: 'claude', observed_at: '2026-12-13T17:00:00Z', note: null },
  ];
  const r = balanceReport(T, { logLines: log, today: TODAY });
  const claude = r.rows.find(x => x.pool === 'Claude')!;
  assert.equal(claude.status, 'UNDER');
  assert.match(claude.under.join(), /week 22% < 40% on day 5/);
  assert.match(formatBalanceReport(r), /Claude:.*UNDER: week 22% < 40% on day 5/);
});

test('Codex week 75 flags OVER', () => {
  const log: BalanceLogEntry[] = [
    { at: '2026-12-13T17:00:00Z', pool: 'Codex', sub_pool: null, window: 'week', used_pct: 75, reached: false, resets_at: null, week_day: 4, status: 'read', source: 'codex', observed_at: '2026-12-13T17:00:00Z', note: null },
  ];
  const r = balanceReport(T, { logLines: log, today: TODAY });
  const codex = r.rows.find(x => x.pool === 'Codex')!;
  assert.equal(codex.status, 'OVER');
  assert.match(codex.over.join(), /week 75% >= 70%/);
});

test('Antigravity with two 5h caps in 7 days flags OVER and uses highest sub_pool from latest capture', () => {
  const log: BalanceLogEntry[] = [
    { at: '2026-12-13T17:00:00Z', pool: 'Antigravity', sub_pool: 'gemini', window: 'week', used_pct: 35, reached: false, resets_at: null, week_day: 3, status: 'read', source: 'agy', observed_at: '2026-12-13T17:00:00Z', note: null },
    { at: '2026-12-13T17:00:00Z', pool: 'Antigravity', sub_pool: 'claude-gpt', window: 'week', used_pct: 10, reached: false, resets_at: null, week_day: 3, status: 'read', source: 'agy', observed_at: '2026-12-13T17:00:00Z', note: null },
    { at: '2026-12-10T10:00:00Z', pool: 'Antigravity', sub_pool: 'gemini', window: '5h', used_pct: 100, reached: true, resets_at: null, week_day: null, status: 'read', source: 'agy', observed_at: '2026-12-10T10:00:00Z', note: null },
    { at: '2026-12-12T10:00:00Z', pool: 'Antigravity', sub_pool: 'gemini', window: '5h', used_pct: 100, reached: false, resets_at: null, week_day: null, status: 'read', source: 'agy', observed_at: '2026-12-12T10:00:00Z', note: null },
    // older than 7 days: should not count
    { at: '2026-12-01T10:00:00Z', pool: 'Antigravity', sub_pool: 'gemini', window: '5h', used_pct: 100, reached: true, resets_at: null, week_day: null, status: 'read', source: 'agy', observed_at: '2026-12-01T10:00:00Z', note: null },
  ];
  const r = balanceReport(T, { logLines: log, today: TODAY });
  const agy = r.rows.find(x => x.pool === 'Antigravity')!;
  assert.equal(agy.week_used, 35);
  assert.equal(agy.five_hour_caps, 2);
  assert.equal(agy.status, 'OVER');
  assert.match(agy.over.join(), /2 5h caps in 7d >= 2/);
});

test('Grok Build unknown prints unknown and is never flagged on usage', () => {
  const raw = JSON.stringify({ at: '2026-12-13T17:00:00Z', pool: 'Grok Build', sub_pool: null, window: 'week', used_pct: null, reached: false, resets_at: null, week_day: 6, status: 'unknown', source: 'manual', observed_at: '2026-12-13T17:00:00Z', note: 'unreadable' });
  const r = balanceReport(T, { logLines: parseBalanceLog(raw), today: TODAY });
  const grok = r.rows.find(x => x.pool === 'Grok Build')!;
  assert.equal(grok.week_used, null);
  assert.equal(grok.status, 'OK');
  assert.match(formatBalanceReport(r), /Grok Build:.*week unknown \(2026-12-13\), OK/);
  assert.match(formatBalanceReport(r), /share = table primaries, not planned work/);
});

test('targets not summing to 100 and unknown providers fail validateTable; diff marks balance lock', () => {
  const badSum = clone();
  badSum.balance!.pools.Claude.target = 50;
  assert.match(validateTable(badSum).join('\n'), /targets sum to 105, must sum to 100/);

  const badProv = clone();
  badProv.balance!.pools.Nobody = { target: 0 };
  assert.match(validateTable(badProv).join('\n'), /provider "Nobody" is not in the table/);

  const d = diffTables(T, badSum);
  assert.ok(d.some(l => l.startsWith('! LOCKED (user 2026-12-13) ~ balance targets changed')), d.join('\n'));
});

test('plan spec computes share from assignWave picks and omits primaries note', () => {
  const r = balanceReport(T, { plan: [{ id: '1', task: 'scoped-code' }, { id: '2', task: 'ui' }], today: TODAY });
  assert.equal(r.share_source, 'plan');
  const txt = formatBalanceReport(r);
  assert.doesNotMatch(txt, /table primaries/);
});

test('routing.ts check passes on the real table', () => {
  const out = execFileSync(process.execPath, ['--experimental-strip-types', ROUTING_SCRIPT, 'check'], { encoding: 'utf8' });
  const parsed = JSON.parse(out);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.errors, []);
});
