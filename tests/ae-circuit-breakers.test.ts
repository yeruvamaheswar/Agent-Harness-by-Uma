import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { journalPath, MAX_REVIEW_REJECTIONS, recordFailure } from '../tools/agents/skills/autonomous-engineering/scripts/journal.ts';
import type { Journal, SliceRecord } from '../tools/agents/skills/autonomous-engineering/scripts/journal.ts';
import { MAX_RESUMES } from '../tools/agents/skills/autonomous-engineering/scripts/options.ts';
import { main } from '../tools/agents/skills/autonomous-engineering/scripts/ae.ts';
import { assignWave, loadTable, providerOf } from '../tools/agents/skills/multi-agent-planning/scripts/routing.ts';
import { familyOf, parseModelRef } from '../tools/agents/skills/autonomous-engineering/scripts/dispatch.ts';

// Circuit breakers (plans/harness-gap-fixes.md, REQ-3, REQ-4, REQ-5): the Review -> Execute and Failover -> Execute
// loops stop after two returns, and every dead end names the user as the next step.
const LEAD = 'Claude (opus/high)';
const planText = () => [
  '---', 'kind: plan', 'title: t', 'status: active', 'updated: 2026-12-15', 'planner: multi-agent-slice-planner', 'mode: standard', '---', 'Summary: test', '',
  '## Slices', '### Slice 1: s1', '- Goal: goal 1', '- Model: Codex (gpt-6.1-sol/medium)', '- Review: Claude (opus/medium)', '- Fallback: Codex (gpt-6-astra/medium)',
  '- Wave: 1 sequential', '- Depends on: none', '- Files: f1.txt', '- Out of scope: src/', '- Accept: accept 1', '- Verify: `test -f f1.txt`', '- State: PLANNED', '- Evidence: none',
  '', '## Open', '- none', '',
].join('\n');

function repo() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ae-breakers-')));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  mkdirSync(join(dir, 'plans'));
  const plan = join(dir, 'plans', 'p.md');
  writeFileSync(plan, planText());
  writeFileSync(join(dir, 'f1.txt'), 'v1\n');
  let t = Date.UTC(2026, 11, 15);
  const run = (...argv: string[]) => main(argv, { cwd: dir, now: () => new Date((t += 1000)) }) as Promise<any>;
  const journal = () => JSON.parse(readFileSync(journalPath(plan), 'utf8')) as Journal;
  return { dir, plan, run, journal, put: (rel: string, body: string) => writeFileSync(join(dir, rel), body) };
}
type R = ReturnType<typeof repo>;
// one Execute -> Verify -> Review round that the reviewer rejects with a fresh note each time (no no-progress repeat)
const rejectedRound = async (r: R, n: number) => {
  await r.run('start', r.plan, '1', '--task-id', `builder-${n}`);
  r.put('f1.txt', `v${n + 1}\n`); // progress: the candidate changes every round
  await r.run('finish', r.plan, '1');
  assert.equal((await r.run('verify', r.plan, '1')).state, 'CHECKED');
  return r.run('review', r.plan, '1', '--reject', '--by', 'rev', '--note', `defect number ${'abcdefgh'[n]}`);
};

test('REQ-3: two review rejections return the slice to Execute; the third stops the loop with FAILED and an escalation', async () => {
  assert.equal(MAX_REVIEW_REJECTIONS, 2);
  const r = repo();
  await r.run('init', r.plan); await r.run('next', r.plan);
  for (const n of [1, 2]) {
    const out = await rejectedRound(r, n);
    assert.equal(out.to, 'READY', `rejection ${n} goes back to Execute`);
    assert.equal(out.escalate, undefined);
  }
  const third = await rejectedRound(r, 3);
  assert.equal(third.to, 'FAILED');
  assert.match(r.journal().slices['1'].history.at(-1)!.reason, /review rejection cap: rejection 3 \(max 2\)/);
  assert.equal(third.escalate.to, 'user');
  assert.match(third.escalate.next, /Risk panel/);
  await assert.rejects(r.run('start', r.plan, '1'), /FAILED/);
  const next = await r.run('next', r.plan);
  assert.deepEqual(next.escalations.map((e: any) => [e.slice, e.state, e.to]), [['1', 'FAILED', 'user']]);
  assert.equal(next.paused, true, 'nothing can move: the run pauses instead of looping');
  assert.deepEqual(next.batch, []);
});

test('REQ-3: the rejection cap counts only review rejections since the last unblock; verify failures keep their own budget', () => {
  const rec = { state: 'AGENT_FINISHED', attempts: [], history: [] } as unknown as SliceRecord;
  const rej = (n: number) => recordFailure(rec, { n, kind: 'review', at: 'x' } as never, 'x', `review note ${'abc'[n]}`);
  rec.attempts.push({ n: 0, kind: 'verify', at: 'x', outcome: 'failed', signature: 'v' } as never);
  rec.budgetFrom = 1; // an unblock after the verify failure
  assert.equal(rej(1).to, 'READY'); rec.state = 'AGENT_FINISHED';
  assert.equal(rej(2).to, 'READY'); rec.state = 'AGENT_FINISHED';
  const third = rej(3);
  assert.equal(third.to, 'FAILED');
  assert.match(third.why, /review rejection cap/);
});

test('REQ-4: two Failover -> Execute resumes are allowed; the third stop blocks with cause resume-cap and escalates', async () => {
  assert.equal(MAX_RESUMES, 2);
  const r = repo();
  await r.run('init', r.plan); await r.run('next', r.plan);
  await r.run('start', r.plan, '1', '--provider', 'codex', '--model', 'gpt-6.1-sol');
  for (const n of [1, 2]) {
    r.put('f1.txt', `progress ${n}\n`); // a new fingerprint each time, so the no-progress rule does not fire
    const out = await r.run('interrupt', r.plan, '1', '--class', 'tool', '--lead', LEAD);
    assert.equal(out.state, 'IN_PROGRESS', `stop ${n} may resume`);
  }
  r.put('f1.txt', 'progress 3\n');
  const third = await r.run('interrupt', r.plan, '1', '--class', 'tool', '--lead', LEAD);
  assert.equal(third.state, 'BLOCKED');
  assert.equal(third.blocked.cause, 'resume-cap');
  assert.match(third.blocked.reason, /resume cap: stop 3 since the last unblock \(max 2 resumes\)/);
  assert.equal(third.escalate.to, 'user');
  assert.equal(r.journal().slices['1'].attempts.flatMap(a => a.interruptions ?? []).length, 3);
  assert.equal((await r.run('status', r.plan)).slices[0].failures, 0, 'an interruption is still not a failed attempt');
  // the user decides; unblock resets the count
  assert.equal((await r.run('unblock', r.plan, '1', '--reason', 'user: provider back, resume')).state, 'IN_PROGRESS');
  r.put('f1.txt', 'progress 4\n');
  assert.equal((await r.run('interrupt', r.plan, '1', '--class', 'tool', '--lead', LEAD)).state, 'IN_PROGRESS');
});

test('REQ-4: three identical stops still report no-progress first, not the resume cap', async () => {
  const r = repo();
  await r.run('init', r.plan); await r.run('next', r.plan);
  await r.run('start', r.plan, '1');
  for (const _ of [1, 2]) await r.run('interrupt', r.plan, '1', '--class', 'tool', '--lead', LEAD);
  const third = await r.run('interrupt', r.plan, '1', '--class', 'tool', '--lead', LEAD);
  assert.equal(third.blocked.cause, 'no-progress');
});

test('REQ-5: an exhausted Fallback ladder pauses and escalates to the user instead of a dead end', () => {
  const T = loadTable();
  const refs = JSON.stringify(T).match(/"[^"]+ \([^"]+\)"/g)!.map(x => JSON.parse(x) as string);
  const everyProvider = [...new Set(refs.flatMap(x => { try { return [providerOf(parseModelRef(x))]; } catch { return []; } }).filter(Boolean))] as string[];
  const [a] = assignWave([{ id: '1', task: 'scoped-code' }], T, everyProvider);
  assert.equal(a.model, null);
  assert.match(a.reason, /^BLOCKED: no available builder.*pause and escalate to the user/);
  assert.equal(a.escalate, 'user');
  const [ok] = assignWave([{ id: '1', task: 'scoped-code' }], T);
  assert.equal(ok.escalate, undefined, 'a routed slice does not escalate');
});

test('REQ-5: a non-risk strong slice routes to a cross-family reviewer on another provider, not the Risk panel', () => {
  const T = loadTable();
  for (const task of ['architecture']) {
    const [a] = assignWave([{ id: '1', task }], T);
    assert.equal(a.panel, undefined);
    assert.ok(a.model && a.reviewer, `${task}: builder and reviewer`);
    assert.notEqual(providerOf(parseModelRef(a.reviewer!)), providerOf(parseModelRef(a.model!)), `${task}: reviewer on another provider`);
    assert.notEqual(familyOf(parseModelRef(a.reviewer!)), familyOf(parseModelRef(a.model!)), `${task}: reviewer from another family`);
  }
});

test('REQ-3/4: ae block escalates with the blocker reason; a repeated blocker keeps the loop advice inside the escalation', async () => {
  const r = repo();
  await r.run('init', r.plan); await r.run('next', r.plan);
  await r.run('start', r.plan, '1');
  const out = await r.run('block', r.plan, '1', '--reason', 'which database: postgres or sqlite?');
  assert.deepEqual([out.escalate.to, out.escalate.reason], ['user', 'which database: postgres or sqlite?']);
  await r.run('unblock', r.plan, '1', '--reason', 'user: postgres');
  const again = await r.run('block', r.plan, '1', '--reason', 'which database: postgres or sqlite?');
  assert.equal(again.loop, 'same-blocker');
  assert.equal(again.escalate.reason, 'which database: postgres or sqlite?');
  assert.match(again.escalate.advice, /same blocker came back/);
  const next = await r.run('next', r.plan);
  assert.equal(next.escalations[0].reason, out.escalate.reason, 'ae next and the command agree');
});
