import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildSnapshot,
  captureUsage,
  computeWeekDay,
  parseAgyUsage,
  parseClaudeUsage,
  parseCodexRollout,
  readAgy,
  readClaude,
  readCodex,
  readGrok,
  writeCapture,
} from '../tools/agents/skills/multi-agent-planning/scripts/usage-capture.ts';
import type { ExecFn, LogEntry } from '../tools/agents/skills/multi-agent-planning/scripts/usage-capture.ts';
import { parseSnapshot } from '../tools/agents/skills/autonomous-engineering/scripts/usage.ts';
import { loadTable, normalizeProvider, poolUsage } from '../tools/agents/skills/multi-agent-planning/scripts/routing.ts';

const ROOT = join(import.meta.dirname, '..');
const FIX = (name: string) => readFileSync(join(ROOT, 'tests/fixtures/usage', name), 'utf8');
const NOW = '2026-12-13T23:00:00.000Z';

const LOG_KEYS = [
  'at', 'pool', 'sub_pool', 'window', 'used_pct', 'reached',
  'resets_at', 'week_day', 'status', 'source', 'observed_at', 'note',
].sort();

function assertLogContract(e: LogEntry) {
  assert.deepEqual(Object.keys(e).sort(), LOG_KEYS);
  assert.equal(typeof e.at, 'string');
  assert.ok(['Claude', 'Codex', 'Antigravity', 'Grok Build'].includes(e.pool));
  assert.ok(e.sub_pool === null || typeof e.sub_pool === 'string');
  assert.ok(['5h', 'week', 'week-fable'].includes(e.window));
  assert.ok(e.used_pct === null || typeof e.used_pct === 'number');
  assert.equal(typeof e.reached, 'boolean');
  assert.ok(e.resets_at === null || typeof e.resets_at === 'string');
  assert.ok(e.week_day === null || (typeof e.week_day === 'number' && e.week_day >= 1 && e.week_day <= 7));
  assert.ok(['read', 'unknown'].includes(e.status));
  assert.equal(typeof e.source, 'string');
  assert.equal(typeof e.observed_at, 'string');
  assert.ok(e.note === null || typeof e.note === 'string');
}

test('parseClaudeUsage parses claude-usage.txt fixture and ignores sign-in warning', () => {
  const entries = parseClaudeUsage(FIX('claude-usage.txt'), NOW);
  assert.equal(entries.length, 3);
  entries.forEach(assertLogContract);

  const [session, week, fable] = entries;
  assert.equal(session.pool, 'Claude');
  assert.equal(session.window, '5h');
  assert.equal(session.used_pct, 20);
  assert.equal(session.status, 'read');
  assert.equal(session.source, 'claude /usage');
  assert.equal(session.resets_at, '2026-12-13T19:20:00.000Z');

  assert.equal(week.window, 'week');
  assert.equal(week.used_pct, 11);
  assert.equal(week.week_day, 3);
  assert.equal(week.resets_at, '2026-12-17T23:00:00.000Z');

  assert.equal(fable.window, 'week-fable');
  assert.equal(fable.used_pct, 2);
  assert.equal(fable.week_day, null);
});

test('parseAgyUsage parses agy-usage.txt fixture and converts remaining to used', () => {
  const entries = parseAgyUsage(FIX('agy-usage.txt'), NOW);
  assert.equal(entries.length, 4);
  entries.forEach(assertLogContract);

  const [gemWeek, gem5h, cgWeek, cg5h] = entries;
  assert.equal(gemWeek.pool, 'Antigravity');
  assert.equal(gemWeek.sub_pool, 'Gemini Models');
  assert.equal(gemWeek.window, 'week');
  assert.equal(gemWeek.used_pct, 5);
  assert.equal(gemWeek.resets_at, '2026-12-20T01:34:21.000Z');
  assert.equal(gemWeek.week_day, computeWeekDay('2026-12-20T01:34:21.000Z', NOW));

  assert.equal(gem5h.sub_pool, 'Gemini Models');
  assert.equal(gem5h.window, '5h');
  assert.equal(gem5h.used_pct, 9);
  assert.equal(gem5h.week_day, null);

  assert.equal(cgWeek.sub_pool, 'Claude and GPT models');
  assert.equal(cgWeek.window, 'week');
  assert.equal(cgWeek.used_pct, 0);
  assert.equal(cgWeek.resets_at, null);
  assert.equal(cgWeek.week_day, null);

  assert.equal(cg5h.sub_pool, 'Claude and GPT models');
  assert.equal(cg5h.window, '5h');
  assert.equal(cg5h.used_pct, 0);
});

test('parseCodexRollout parses codex-rollout.jsonl fixture and preserves observed_at', () => {
  const entries = parseCodexRollout(FIX('codex-rollout.jsonl'), NOW);
  assert.equal(entries.length, 2);
  entries.forEach(assertLogContract);

  const [fiveH, week] = entries;
  assert.equal(fiveH.pool, 'Codex');
  assert.equal(fiveH.window, '5h');
  assert.equal(fiveH.used_pct, 4);
  assert.equal(fiveH.reached, false);
  assert.equal(fiveH.observed_at, '2026-12-13T22:40:10.851Z');
  assert.equal(fiveH.resets_at, new Date(1797219362 * 1000).toISOString());

  assert.equal(week.window, 'week');
  assert.equal(week.used_pct, 6);
  assert.equal(week.observed_at, '2026-12-13T22:40:10.851Z');
  assert.equal(week.resets_at, new Date(1797706629 * 1000).toISOString());
  assert.ok(week.week_day !== null && week.week_day >= 1 && week.week_day <= 7);
});

test('parseCodexRollout sets reached=true when rate_limit_reached_type is non-null', () => {
  const raw = JSON.parse(FIX('codex-rollout.jsonl').trim());
  raw.payload.rate_limits.rate_limit_reached_type = 'primary';
  const entries = parseCodexRollout(JSON.stringify(raw), NOW);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].reached, true);
  assert.equal(entries[1].reached, true);
});

test('garbage text and missing rate_limits return unknown with used_pct null', () => {
  const claude = parseClaudeUsage('not usage output at all', NOW);
  assert.equal(claude.length, 1);
  assert.equal(claude[0].status, 'unknown');
  assert.equal(claude[0].used_pct, null);
  assert.equal(claude[0].window, 'week');
  assertLogContract(claude[0]);

  const agy = parseAgyUsage('garbage\trow', NOW);
  assert.equal(agy.length, 1);
  assert.equal(agy[0].status, 'unknown');
  assert.equal(agy[0].used_pct, null);
  assert.equal(agy[0].window, 'week');
  assertLogContract(agy[0]);

  const codexNoRl = parseCodexRollout('{"timestamp":"2026-12-13T22:00:00Z","type":"event_msg","payload":{"type":"other"}}\n', NOW);
  assert.equal(codexNoRl.length, 1);
  assert.equal(codexNoRl[0].status, 'unknown');
  assert.equal(codexNoRl[0].used_pct, null);
  assert.equal(codexNoRl[0].window, 'week');
  assertLogContract(codexNoRl[0]);
});

test('readGrok returns unknown by default (matching grok-usage.txt error) and manual read when --grok PCT given', () => {
  assert.match(FIX('grok-usage.txt'), /can't show your plan's usage/);

  const unk = readGrok(NOW);
  assert.equal(unk.length, 1);
  assert.equal(unk[0].pool, 'Grok Build');
  assert.equal(unk[0].status, 'unknown');
  assert.equal(unk[0].used_pct, null);
  assert.equal(unk[0].window, 'week');
  assertLogContract(unk[0]);

  const manual = readGrok(NOW, 35);
  assert.equal(manual.length, 1);
  assert.equal(manual[0].pool, 'Grok Build');
  assert.equal(manual[0].status, 'read');
  assert.equal(manual[0].used_pct, 35);
  assert.equal(manual[0].source, 'manual');
  assertLogContract(manual[0]);
});

test('runners handle exec failures gracefully without throwing', async () => {
  const failExec: ExecFn = async () => { throw new Error('ENOENT'); };
  const [c, a] = await Promise.all([readClaude(NOW, failExec), readAgy(NOW, failExec)]);
  assert.equal(c[0].status, 'unknown');
  assert.match(c[0].note ?? '', /ENOENT/);
  assert.equal(a[0].status, 'unknown');
  assert.match(a[0].note ?? '', /ENOENT/);
});

test('buildSnapshot passes parseSnapshot, omits unknown pools, and works with routing.ts normalizeProvider + poolUsage', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'usage-cap-test-'));
  try {
    const codexDir = join(tmp, 'sessions', '2026', '12', '13');
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(join(codexDir, 'rollout-1.jsonl'), FIX('codex-rollout.jsonl'));

    const mockExec: ExecFn = async (cmd) => {
      if (cmd === 'claude') return { stdout: FIX('claude-usage.txt'), stderr: '' };
      if (cmd === 'agy') return { stdout: FIX('agy-usage.txt'), stderr: '' };
      throw new Error(`unexpected cmd ${cmd}`);
    };

    const { entries, snapshot } = await captureUsage({
      nowIso: NOW,
      exec: mockExec,
      codexSessionsRoot: join(tmp, 'sessions'),
    });

    entries.forEach(assertLogContract);
    assert.ok(!('Grok Build' in snapshot.agents), 'unknown pool omitted from snapshot');
    assert.deepEqual(Object.keys(snapshot.agents).sort(), ['Antigravity', 'Claude', 'Codex']);

    const table = loadTable();
    for (const name of Object.keys(snapshot.agents)) {
      assert.equal(normalizeProvider(name, table), name);
    }

    const parsed = parseSnapshot(snapshot);
    assert.deepEqual(parsed.ignored, []);
    assert.ok(parsed.agents.Claude.limits!.length === 3);
    assert.ok(parsed.agents.Codex.limits!.length === 2);
    assert.ok(parsed.agents.Antigravity.limits!.length === 4);

    const used = poolUsage(snapshot, table);
    assert.equal(used.Claude, 20);
    assert.equal(used.Codex, 6);
    assert.equal(used.Antigravity, 9);

    const stateDir = join(tmp, 'state');
    const { logPath, snapshotPath } = writeCapture(stateDir, entries, snapshot);
    const lines = readFileSync(logPath, 'utf8').trim().split('\n').map(l => JSON.parse(l) as LogEntry);
    assert.equal(lines.length, entries.length);
    lines.forEach(assertLogContract);
    const diskSnap = JSON.parse(readFileSync(snapshotPath, 'utf8'));
    assert.deepEqual(parseSnapshot(diskSnap).ignored, []);

    // Also verify Grok Build in snapshot when --grok is provided (emitted as Cursor for parseSnapshot, normalized back to Grok Build)
    const withGrok = buildSnapshot([...entries, ...readGrok(NOW, 42)]);
    assert.ok('Cursor' in withGrok.agents);
    assert.equal(normalizeProvider('Cursor', table), 'Grok Build');
    assert.deepEqual(parseSnapshot(withGrok).ignored, []);
    assert.equal(poolUsage(withGrok, table)['Grok Build'], 42);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('readCodex returns unknown when no rollout file exists', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'usage-cap-empty-'));
  try {
    const res = readCodex(NOW, tmp);
    assert.equal(res.length, 1);
    assert.equal(res[0].status, 'unknown');
    assert.equal(res[0].used_pct, null);
    assertLogContract(res[0]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// Regressions from the Codex Astra review of c946750.
test('computeWeekDay gives no day for a reset already past', () => {
  assert.equal(computeWeekDay('2026-12-12T00:00:00Z', '2026-12-13T00:00:00Z'), null);
});

test('a Claude week day outside 1..7 is recorded as null', () => {
  const e = parseClaudeUsage('Current week (all models): 11% used · day 9 of 7 · resets Dec 17 at 11pm (UTC)', '2026-12-13T00:00:00Z');
  assert.equal(e.find(x => x.window === 'week')?.week_day, null);
});

test('a Codex line without timestamp says so in the note', () => {
  const line = JSON.stringify({ payload: { rate_limits: { primary: { used_percent: 5, window_minutes: 300 } } } });
  const [e] = parseCodexRollout(line, '2026-12-13T00:00:00Z');
  assert.equal(e.status, 'read');
  assert.match(e.note ?? '', /no timestamp/);
});

test('readCodex skips a newer rollout whose rate_limits is null and reads the older real one', () => {
  const root = mkdtempSync(join(tmpdir(), 'codex-sessions-'));
  try {
    const today = join(root, '2026', '12', '13'), older = join(root, '2026', '12', '12');
    mkdirSync(today, { recursive: true }); mkdirSync(older, { recursive: true });
    writeFileSync(join(today, 'rollout-new.jsonl'), JSON.stringify({ timestamp: '2026-12-13T10:00:00Z', payload: { rate_limits: null } }) + '\n');
    writeFileSync(join(older, 'rollout-old.jsonl'), JSON.stringify({ timestamp: '2026-12-12T10:00:00Z', payload: { rate_limits: { secondary: { used_percent: 90, window_minutes: 10080 } } } }) + '\n');
    const e = readCodex('2026-12-13T12:00:00Z', root);
    assert.equal(e.find(x => x.window === 'week')?.used_pct, 90);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('readCodex survives an unreadable date folder', () => {
  const root = mkdtempSync(join(tmpdir(), 'codex-sessions-'));
  try {
    mkdirSync(join(root, '2026', '12'), { recursive: true });
    writeFileSync(join(root, '2026', '12', '13'), 'not a folder'); // readdirSync throws ENOTDIR
    const e = readCodex('2026-12-13T12:00:00Z', root);
    assert.equal(e[0].status, 'unknown');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
