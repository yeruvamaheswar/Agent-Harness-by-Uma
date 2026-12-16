import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../tools/agents/skills/autonomous-engineering/scripts/ae.ts';
import { appendTelemetry, readTelemetry, readTelemetryFiles, telemetryPath, parseTokens } from '../tools/agents/skills/autonomous-engineering/scripts/telemetry.ts';
import { assignWave, loadTable, mergeUsage, telemetryUsage, TELEMETRY_FRESH_MS, TELEMETRY_MAX_MS } from '../tools/agents/skills/multi-agent-planning/scripts/routing.ts';

// Telemetry -> budget (plans/harness-gap-fixes.md, REQ-6, REQ-7): Execute, Review and Verify append one row each to
// plans/<slug>.telemetry.jsonl, and routing assign reads pool readings from it, so the 70%/90% step-down is closed-loop.
const LEAD = 'Claude (opus/high)';
const ROUTING = join(import.meta.dirname, '..', 'tools/agents/skills/multi-agent-planning/scripts/routing.ts');
const planText = (verify = '`test -f f1.txt`') => [
  '---', 'kind: plan', 'title: t', 'status: active', 'updated: 2026-12-15', 'planner: multi-agent-slice-planner', 'mode: standard', '---', 'Summary: test', '',
  '## Slices', '### Slice 1: s1', '- Goal: goal 1', '- Model: Codex (gpt-6.1-sol/medium)', '- Review: Claude (opus/medium)', '- Fallback: Codex (gpt-6-astra/medium)',
  '- Wave: 1 sequential', '- Depends on: none', '- Files: f1.txt', '- Out of scope: src/', '- Accept: accept 1', `- Verify: ${verify}`, '- State: PLANNED', '- Evidence: none',
  '', '## Open', '- none', '',
].join('\n');
function repo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ae-telemetry-')));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  mkdirSync(join(dir, 'plans'));
  const plan = join(dir, 'plans', 'p.md');
  writeFileSync(plan, planText());
  writeFileSync(join(dir, 'f1.txt'), 'v1\n');
  let t = Date.UTC(2026, 11, 15, 9);
  const run = (...argv: string[]) => main(argv, { cwd: dir, now: () => new Date((t += 1000)) }) as Promise<any>;
  return { dir, plan, run, rows: () => readTelemetry(telemetryPath(plan)).rows, at: () => new Date(t) };
}

test('REQ-6: finish, verify, review and a quota interrupt each append one row with model, tokens, retries and outcome', async () => {
  const r = repo();
  await r.run('init', r.plan); await r.run('next', r.plan);
  const key = (await r.run('start', r.plan, '1', '--provider', 'codex', '--model', 'gpt-6.1-sol', '--effort', 'medium')).launchKey;
  const stop = await r.run('interrupt', r.plan, '1', '--class', 'quota', '--lead', LEAD, '--reset-at', '2026-12-15T14:00:00Z');
  assert.equal(stop.state, 'IN_PROGRESS');
  await r.run('finish', r.plan, '1', '--launch-key', key, '--tokens', '41000');
  await r.run('verify', r.plan, '1');
  await r.run('review', r.plan, '1', '--by', 'rev', '--note', 'diff read', '--provider', 'claude', '--model', 'opus', '--effort', 'medium', '--tokens', '9000');
  const rows = r.rows();
  assert.deepEqual(rows.map(x => [x.event, x.outcome]), [['interrupt', 'IN_PROGRESS'], ['work', 'AGENT_FINISHED'], ['verify', 'CHECKED'], ['review', 'VERIFIED']]);
  assert.deepEqual(rows[0].pools, { codex: 100 }, 'a quota stop is an observed reading of that pool');
  assert.equal(rows[0].resetAt, '2026-12-15T14:00:00.000Z');
  assert.deepEqual([rows[1].provider, rows[1].model, rows[1].effort, rows[1].tokens, rows[1].retries], ['codex', 'gpt-6.1-sol', 'medium', 41000, 0]);
  assert.equal(rows[2].tokens, null, 'no estimate given: null, never invented');
  assert.deepEqual([rows[3].provider, rows[3].model, rows[3].tokens], ['claude', 'opus', 9000]);
  // the telemetry file is engine bookkeeping: it does not change the slice fingerprint or count as an untracked leftover
  assert.deepEqual((await r.run('recover', r.plan)).staleEvidence, []);
});

test('REQ-6: a refused command writes no row; a rejected review records the retry count; bad --tokens is refused', async () => {
  const r = repo();
  await r.run('init', r.plan); await r.run('next', r.plan);
  await r.run('start', r.plan, '1'); await r.run('finish', r.plan, '1');
  await assert.rejects(r.run('review', r.plan, '1', '--by', 'rev', '--note', 'x'), /run ae verify first/);
  assert.deepEqual(r.rows().map(x => x.event), ['work']);
  await r.run('verify', r.plan, '1');
  await r.run('review', r.plan, '1', '--reject', '--by', 'rev', '--note', 'missing edge');
  const last = r.rows().at(-1)!;
  assert.deepEqual([last.event, last.outcome, last.retries], ['review', 'READY', 1]);
  for (const bad of ['-1', '1.5', 'lots', '']) assert.throws(() => parseTokens(bad), /--tokens/);
  assert.equal(parseTokens(undefined), null);
  // string values are still redacted; the tokens number survives
  const f = join(r.dir, 'plans', 'x.telemetry.jsonl');
  assert.equal(appendTelemetry(f, [{ v: 1, at: 'x', event: 'work', tokens: 7, outcome: 'API_TOKEN=supersecretvalue123' }]), undefined);
  assert.doesNotMatch(readFileSync(f, 'utf8'), /supersecretvalue123/);
  assert.equal(readTelemetry(f).rows[0].tokens, 7);
});

test('REQ-6: ae usage --snapshot records the observed pools', async () => {
  const r = repo();
  await r.run('init', r.plan); await r.run('next', r.plan);
  await r.run('start', r.plan, '1', '--provider', 'codex');
  const snap = join(r.dir, 'snap.json');
  writeFileSync(snap, JSON.stringify({ agents: { Codex: { limits: [{ kind: 'quota', usedPct: 92 }, { kind: 'context', usedPct: 99 }] } } }));
  await r.run('usage', r.plan, '1', '--snapshot', snap);
  assert.deepEqual(r.rows().at(-1)!.pools, { Codex: 92 }, 'context is per session, not a pool');
});

test('REQ-7: telemetry readings feed the 70%/90% effort step-down; newest wins; stale and reset readings drop out', () => {
  const T = loadTable(), now = new Date('2026-12-15T12:00:00Z');
  const row = (at: string, pools: Record<string, number>, resetAt?: string) => ({ v: 1 as const, at, event: 'usage' as const, tokens: null, pools, ...(resetAt ? { resetAt } : {}) });
  assert.deepEqual(telemetryUsage([row('2026-12-15T11:00:00Z', { Codex: 95 }), row('2026-12-15T11:30:00Z', { codex: 40 })], T, now), { Codex: 40 }, 'newest reading wins; driver ids map to providers');
  assert.deepEqual(telemetryUsage([row(new Date(now.getTime() - TELEMETRY_FRESH_MS - 1).toISOString(), { Codex: 95 })], T, now), {}, 'older than the fresh window');
  assert.deepEqual(telemetryUsage([row('2026-12-15T11:00:00Z', { Codex: 100 }, '2026-12-15T11:59:00Z')], T, now), {}, 'past its reset');
  assert.deepEqual(telemetryUsage([row('2026-12-15T11:00:00Z', { Nobody: 80, Codex: 150 })], T, now), {}, 'unknown pools and bad numbers are skipped');
  assert.deepEqual(mergeUsage({ Codex: 60 }, { Codex: 75, Claude: 10 }), { Codex: 75, Claude: 10 });
  // the budget reads it: a mid row's builder on a 75% pool runs one effort step lower than with no reading
  const plain = assignWave([{ id: '1', task: 'scoped-code' }], T)[0];
  const p = plain.model!.split(' (')[0];
  const busy = assignWave([{ id: '1', task: 'scoped-code' }], T, [], telemetryUsage([row('2026-12-15T11:00:00Z', { [p]: 75 })], T, now))[0];
  assert.notEqual(busy.model, plain.model, `effort steps down on ${p}`);
});

test('REQ-7: routing assign reads plans/*.telemetry.jsonl by default and --telemetry none turns it off', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ae-telemetry-cli-')));
  mkdirSync(join(dir, 'plans'));
  const run = (...a: string[]) => JSON.parse(spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', ROUTING, 'assign', '1:scoped-code', ...a], { cwd: dir, encoding: 'utf8' }).stdout);
  const plain = run('--telemetry', 'none')[0];
  const p = plain.model.split(' (')[0];
  writeFileSync(join(dir, 'plans', 'x.telemetry.jsonl'), JSON.stringify({ v: 1, at: new Date().toISOString(), event: 'usage', tokens: null, pools: { [p]: 92 } }) + '\n');
  const read = run()[0];
  // the default read counts the busy pool: the slice moves to an idle pool, or stays and runs lower effort
  assert.notEqual(read.model, plain.model, 'the telemetry reading changed the choice');
  assert.ok(!read.model.startsWith(`${p} (`) || /pool 92% used/.test(read.reason), read.reason);
  assert.equal(run('--telemetry', 'none')[0].model, plain.model);
  assert.ok(existsSync(join(dir, 'plans', 'x.telemetry.jsonl')));
});

test('REQ-6: block and fail write rows that name the plan; repeated --tokens takes the last value, as the command does', async () => {
  const r = repo();
  await r.run('init', r.plan); await r.run('next', r.plan);
  await r.run('start', r.plan, '1', '--provider', 'codex');
  await r.run('block', r.plan, '1', '--reason', 'needs a key', '--tokens', '5', '--tokens', '6');
  const b = r.rows().at(-1)!;
  assert.deepEqual([b.event, b.outcome, b.plan, b.slice, b.tokens], ['work', 'BLOCKED', 'p.md', '1', 6]);
  // nothing after `ae check --` is an ae flag: a worker's command may carry its own --tokens
  assert.equal((await r.run('check', r.plan, '--', 'npm', 'test', '--tokens', 'lots')).decision, 'allow');
});

test('REQ-6: a planted link at the telemetry path is refused; a write failure is a redacted warning, never an error', async () => {
  const r = repo();
  await r.run('init', r.plan);
  const outside = join(realpathSync(mkdtempSync(join(tmpdir(), 'ae-telemetry-out-'))), 'stolen.jsonl');
  symlinkSync(outside, telemetryPath(r.plan));
  await assert.rejects(r.run('next', r.plan), /refusing to use .*telemetry\.jsonl: it is a symlink/);
  assert.equal(existsSync(outside), false);
  // appendTelemetry itself never follows a link either
  assert.match(appendTelemetry(telemetryPath(r.plan), [{ v: 1, at: 'x', event: 'work', tokens: null }])!, /telemetry not written/);
  assert.equal(existsSync(outside), false);
  const q = repo();
  await q.run('init', q.plan); await q.run('next', q.plan);
  await q.run('start', q.plan, '1');
  mkdirSync(telemetryPath(q.plan)); // a directory where the file goes: the append fails
  const done = await q.run('finish', q.plan, '1');
  assert.equal(done.state, 'AGENT_FINISHED', 'the state move stands');
  assert.match(done.telemetryWarning, /telemetry not written to .*EISDIR/);
  const secret = join(q.dir, 'plans', 'API_TOKEN=supersecretvalue123');
  mkdirSync(secret);
  assert.doesNotMatch(appendTelemetry(secret, [{ v: 1, at: 'x', event: 'work', tokens: null }])!, /supersecretvalue123/);
  // pool names are redacted like any other string
  const f = join(q.dir, 'plans', 'y.telemetry.jsonl');
  appendTelemetry(f, [{ v: 1, at: 'x', event: 'usage', tokens: null, pools: { 'API_TOKEN=supersecretvalue123': 50 } }]);
  assert.doesNotMatch(readFileSync(f, 'utf8'), /supersecretvalue123/);
});

test('REQ-7: a reading with a bad time or a non-finite percent is skipped; newer means a later parsed time', () => {
  const T = loadTable(), now = new Date('2026-12-15T12:00:00Z');
  const row = (at: string, pools: Record<string, number>, resetAt?: string) => ({ v: 1 as const, at, event: 'usage' as const, tokens: null, pools, ...(resetAt ? { resetAt } : {}) });
  assert.deepEqual(telemetryUsage([row('2026-12-15T11:00:00Z', { Codex: 100 }, 'soon')], T, now), {}, 'an unparseable reset is never fresh forever');
  assert.deepEqual(telemetryUsage([row('2026-12-15T11:00:00Z', { Codex: NaN, Claude: Infinity })], T, now), {});
  assert.deepEqual(telemetryUsage([row('2026-12-15T11:00:00.500Z', { Codex: 30 }), row('2026-12-15T11:00:00Z', { Codex: 90 })], T, now), { Codex: 30 }, 'milliseconds count');
  assert.deepEqual(telemetryUsage([row('2026-12-15T12:30:00+02:00', { Codex: 30 }), row('2026-12-15T11:00:00Z', { Codex: 90 })], T, now), { Codex: 90 }, '12:30+02:00 is 10:30Z, older');
});

test('REQ-7: the telemetry window is rolling: a far reset or a future-dated row cannot pin a pool as the log grows', () => {
  const T = loadTable(), now = new Date('2026-12-15T12:00:00Z');
  const row = (at: string, pools: Record<string, number>, resetAt?: string) => ({ v: 1 as const, at, event: 'usage' as const, tokens: null, pools, ...(resetAt ? { resetAt } : {}) });
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  assert.deepEqual(telemetryUsage([row(ago(3 * 86400_000), { Codex: 100 }, '2026-12-18T00:00:00Z')], T, now), { Codex: 100 }, 'a weekly stop holds until its reset');
  assert.deepEqual(telemetryUsage([row(ago(TELEMETRY_MAX_MS + 1), { Codex: 100 }, '2099-01-01T00:00:00Z')], T, now), {}, 'a reset past a week is capped');
  assert.deepEqual(telemetryUsage([row('2099-01-01T00:00:00Z', { Codex: 95 }), row('2026-12-15T11:30:00Z', { Codex: 20 })], T, now), { Codex: 20 }, 'a future-dated row is skipped, not newest forever');
  // a long log of old 95% rows: only fresh readings count, so the pool is not pinned
  const old = Array.from({ length: 500 }, (_, i) => row(ago(TELEMETRY_FRESH_MS + 60_000 + i * 60_000), { Codex: 95 }));
  assert.deepEqual(telemetryUsage([...old, row(ago(60_000), { Codex: 10 })], T, now), { Codex: 10 });
  assert.deepEqual(telemetryUsage(old, T, now), {}, 'old readings expire');
});

test('REQ-7: telemetry discovery reads regular files in name order and warns on what it cannot read', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ae-telemetry-files-')));
  const line = (pct: number) => JSON.stringify({ v: 1, at: '2026-12-15T11:00:00Z', event: 'usage', tokens: null, pools: { Codex: pct } }) + '\n';
  assert.deepEqual(readTelemetryFiles(undefined, join(dir, 'nothing')), { rows: [], warnings: [] }, 'no plans folder');
  writeFileSync(join(dir, 'plans'), 'a file, not a folder');
  assert.deepEqual(readTelemetryFiles(undefined, join(dir, 'plans')), { rows: [], warnings: [] });
  const plans = join(dir, 'p2');
  mkdirSync(plans);
  writeFileSync(join(plans, 'b.telemetry.jsonl'), line(20) + 'not json\n');
  writeFileSync(join(plans, 'a.telemetry.jsonl'), line(10));
  mkdirSync(join(plans, 'c.telemetry.jsonl'));
  symlinkSync(join(plans, 'a.telemetry.jsonl'), join(plans, 'd.telemetry.jsonl'));
  const got = readTelemetryFiles(undefined, plans);
  assert.deepEqual(got.rows.map(x => x.pools), [{ Codex: 10 }, { Codex: 20 }], 'a then b; the directory and the link are left out');
  assert.deepEqual(got.warnings, [`telemetry ${join(plans, 'b.telemetry.jsonl')}: 1 line(s) skipped, not version-1 rows`]);
  const named = readTelemetryFiles([join(plans, 'c.telemetry.jsonl')]);
  assert.equal(named.rows.length, 0);
  assert.match(named.warnings[0], /c\.telemetry\.jsonl not read: .*EISDIR/);
});
