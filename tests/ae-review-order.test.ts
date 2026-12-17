import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { journalPath, saveJournal, withLock } from '../tools/agents/skills/autonomous-engineering/scripts/journal.ts';
import type { Journal } from '../tools/agents/skills/autonomous-engineering/scripts/journal.ts';
import { main } from '../tools/agents/skills/autonomous-engineering/scripts/ae.ts';

// Verify before review (plans/harness-gap-fixes.md, REQ-1, NOT-1, REQ-2): deterministic checks run first, and a
// cross-family reviewer only reads a candidate whose checks passed on the files it reads.
const AE = join(dirname(fileURLToPath(import.meta.url)), '..', 'tools/agents/skills/autonomous-engineering/scripts/ae.ts');

type S = { n: number; deps?: string; verify?: string; review?: string; wave?: string };
const slice = (s: S) => [
  `### Slice ${s.n}: s${s.n}`, `- Goal: goal ${s.n}`, '- Model: Claude (sonnet/high)', `- Review: ${s.review ?? 'Codex (auto)'}`, '- Fallback: Claude (opus/high)',
  `- Wave: ${s.wave ?? `${s.n} sequential`}`, `- Depends on: ${s.deps ?? 'none'}`, `- Files: f${s.n}.txt`, '- Out of scope: src/',
  `- Accept: accept ${s.n}`, `- Verify: ${s.verify ?? '`test -f f' + s.n + '.txt`'}`, '- State: PLANNED', '- Evidence: none', '',
].join('\n');
const planText = (slices: S[]) => `---\nkind: plan\ntitle: t\nstatus: active\nupdated: 2026-12-15\nplanner: multi-agent-slice-planner\nmode: standard\n---\nSummary: test\n\n## Slices\n${slices.map(slice).join('\n')}\n## Open\n- none\n`;

function repo(slices: S[]) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ae-order-')));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  mkdirSync(join(dir, 'plans'));
  const plan = join(dir, 'plans', 'p.md');
  writeFileSync(plan, planText(slices));
  for (const s of slices) writeFileSync(join(dir, `f${s.n}.txt`), `v1 ${s.n}\n`);
  let t = Date.UTC(2026, 11, 15);
  const now = () => new Date((t += 1000));
  const run = (...argv: string[]) => main(argv, { cwd: dir, now }) as Promise<any>;
  const journal = () => JSON.parse(readFileSync(journalPath(plan), 'utf8')) as Journal;
  const finished = async (id: string) => { await run('start', plan, id, '--task-id', `builder-${id}`); await run('finish', plan, id); };
  return { dir, plan, run, journal, finished, state: (id: string) => journal().slices[id].state, put: (rel: string, body: string) => writeFileSync(join(dir, rel), body) };
}

test('REQ-1: a finished slice is verified first; review is refused before the check and moves CHECKED to VERIFIED after it', async () => {
  const r = repo([{ n: 1 }, { n: 2, deps: 'slice 1' }]);
  await r.run('init', r.plan); await r.run('next', r.plan);
  await r.finished('1');
  const finish = r.journal();
  await assert.rejects(r.run('review', r.plan, '1', '--by', 'rev', '--note', 'looks right'), /deterministic checks have not passed; run ae verify first/);
  assert.deepEqual(r.journal(), finish, 'a refused review writes nothing');
  const waiting = await r.run('next', r.plan);
  assert.deepEqual(waiting.needsVerify, ['1']);
  assert.deepEqual(waiting.needsReview, []);

  const checked = await r.run('verify', r.plan, '1');
  assert.equal(checked.to, 'CHECKED');
  assert.equal(checked.checked, true);
  assert.equal(checked.verified, false);
  assert.equal(checked.evidence.exitCode, 0);
  assert.match(checked.next, /cross-family review/);
  const mid = await r.run('next', r.plan);
  assert.deepEqual(mid.needsReview, ['1']);
  assert.deepEqual(mid.needsVerify, []);
  assert.equal(r.state('2'), 'PLANNED', 'CHECKED does not release a dependent: it is not settled');

  const reviewed = await r.run('review', r.plan, '1', '--by', 'rev', '--note', 'diff read');
  assert.equal(reviewed.to, 'VERIFIED');
  assert.equal(reviewed.verified, true);
  assert.equal(reviewed.evidence.exitCode, 0);
  const moves = r.journal().slices['1'].history.map(h => h.to);
  assert.deepEqual(moves.slice(-3), ['AGENT_FINISHED', 'CHECKED', 'VERIFIED']);
  await r.run('next', r.plan);
  assert.equal(r.state('2'), 'READY');
});

test('NOT-1: a failed check returns the slice to READY and no reviewer is ever recorded for it', async () => {
  const r = repo([{ n: 1, verify: '`grep -q v2 f1.txt`' }]);
  await r.run('init', r.plan); await r.run('next', r.plan);
  await r.finished('1');
  const failed = await r.run('verify', r.plan, '1');
  assert.equal(failed.to, 'READY');
  assert.equal(failed.verified, false);
  assert.equal(failed.checked, undefined);
  await assert.rejects(r.run('review', r.plan, '1', '--by', 'rev', '--note', 'ok'), /slice 1 is READY/);
  await assert.rejects(r.run('review', r.plan, '1', '--reject', '--by', 'rev', '--note', 'bad'), /slice 1 is READY/);
  const kinds = r.journal().slices['1'].attempts.map(a => a.kind);
  assert.deepEqual(kinds, ['work', 'verify']);
  assert.equal(r.journal().slices['1'].attempts[1].outcome, 'failed');
});

test('REQ-2: a change after the check refuses the review until verify runs again on the new files', async () => {
  const r = repo([{ n: 1 }]);
  await r.run('init', r.plan); await r.run('next', r.plan);
  await r.finished('1');
  await r.run('verify', r.plan, '1');
  r.put('f1.txt', 'edited after the check\n');
  const before = r.journal();
  await assert.rejects(r.run('review', r.plan, '1', '--by', 'rev', '--note', 'ok'), /files changed after the check .*run ae verify again/);
  assert.deepEqual(r.journal(), before, 'nothing written');
  const again = await r.run('verify', r.plan, '1');
  assert.equal(again.state, 'CHECKED');
  assert.equal(again.checked, true);
  assert.equal(r.journal().slices['1'].evidence.length, 2);
  assert.equal((await r.run('review', r.plan, '1', '--by', 'rev', '--note', 'ok')).to, 'VERIFIED');
});

test('a review rejection of a CHECKED slice returns it to READY, marks the check stale, and counts one failure', async () => {
  const r = repo([{ n: 1 }]);
  await r.run('init', r.plan); await r.run('next', r.plan);
  await r.finished('1');
  await r.run('verify', r.plan, '1');
  const out = await r.run('review', r.plan, '1', '--reject', '--by', 'rev', '--note', 'missing edge case');
  assert.equal(out.to, 'READY');
  assert.equal(out.failures, 1);
  assert.ok(r.journal().slices['1'].evidence.every(e => e.stale === true));
});

test('Review: CI reaches VERIFIED on the check alone; a manual Verify step keeps review, then sign-off', async () => {
  const r = repo([{ n: 1, review: 'CI' }, { n: 2, verify: 'open the page and read it', wave: '1 parallel' }]);
  await r.run('init', r.plan); await r.run('next', r.plan);
  await r.finished('1');
  const ci = await r.run('verify', r.plan, '1');
  assert.equal(ci.to, 'VERIFIED');
  assert.equal(ci.verified, true);

  await r.finished('2');
  assert.deepEqual((await r.run('next', r.plan)).needsReview, ['2']);
  await assert.rejects(r.run('verify', r.plan, '2', '--manual', '--by', 'Uma', '--note', 'ok'), /manual Verify step and is not reviewed; run review first/);
  assert.equal((await r.run('review', r.plan, '2', '--by', 'rev', '--note', 'ok')).to, 'REVIEWED');
  assert.equal((await r.run('verify', r.plan, '2', '--manual', '--by', 'Uma', '--note', 'page read')).to, 'ACCEPTED');
});

test('a journal from the old order (REVIEWED with a command) still verifies straight to VERIFIED', async () => {
  const r = repo([{ n: 1 }]);
  await r.run('init', r.plan); await r.run('next', r.plan);
  await r.finished('1');
  const j = r.journal();
  j.slices['1'].history.push({ at: '2026-12-15T00:00:00.000Z', from: 'AGENT_FINISHED', to: 'REVIEWED', reason: 'reviewed by an older engine' });
  j.slices['1'].state = 'REVIEWED';
  j.slices['1'].review = { by: 'rev', note: 'old order', at: '2026-12-15T00:00:00.000Z' };
  await withLock(journalPath(r.plan), () => saveJournal(journalPath(r.plan), j));
  assert.deepEqual((await r.run('next', r.plan)).needsVerify, ['1']);
  const out = await r.run('verify', r.plan, '1');
  assert.equal(out.to, 'VERIFIED');
  assert.equal(out.verified, true);
});

test('recover reports a CHECKED slice whose files changed and --apply demotes it to AGENT_FINISHED', async () => {
  const r = repo([{ n: 1 }]);
  await r.run('init', r.plan); await r.run('next', r.plan);
  await r.finished('1');
  await r.run('verify', r.plan, '1');
  r.put('f1.txt', 'changed\n');
  const report = await r.run('recover', r.plan);
  assert.deepEqual(report.staleEvidence.map((x: { slice: string }) => x.slice), ['1']);
  const applied = await r.run('recover', r.plan, '--apply');
  assert.deepEqual(applied.applied.map((x: { from: string; to: string }) => `${x.from}->${x.to}`), ['CHECKED->AGENT_FINISHED']);
  assert.equal(r.state('1'), 'AGENT_FINISHED');
});

test('the CLI exits 0 when verify reaches CHECKED, and finish names verify as the next step', async () => {
  const r = repo([{ n: 1 }]);
  await r.run('init', r.plan); await r.run('next', r.plan);
  await r.run('start', r.plan, '1');
  assert.equal((await r.run('finish', r.plan, '1')).next, 'verify (deterministic checks), then review');
  const cli = spawnSync(process.execPath, ['--experimental-strip-types', AE, 'verify', r.plan, '1'], { cwd: r.dir, encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).state, 'CHECKED');
});

test('NOT-1: a reviewer-family conflict never masks "run ae verify first" on an unchecked command slice', async () => {
  // the builder is Claude; a Claude reviewer would trip the family guard, but the missing check is reported first
  const r = repo([{ n: 1 }]);
  await r.run('init', r.plan); await r.run('next', r.plan);
  await r.run('start', r.plan, '1', '--task-id', 'builder-1', '--provider', 'claudeAgent', '--model', 'claude-sonnet-5-5');
  await r.run('finish', r.plan, '1');
  for (const by of ['Claude (opus/high)', 'Cursor (auto)']) {
    await assert.rejects(r.run('review', r.plan, '1', '--by', by, '--note', 'ok'), /run ae verify first/, by);
  }
});
