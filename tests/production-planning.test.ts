import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkPlan } from '../tools/agents/skills/multi-agent-planning/scripts/check-plan.ts';
import { main } from '../tools/agents/skills/autonomous-engineering/scripts/ae.ts';
import { parsePlan } from '../tools/agents/skills/autonomous-engineering/scripts/plan.ts';

const plan = 'plans/sample.md';
const spec = [
  '---', 'kind: plan', 'planner: multi-agent-planning', 'mode: quick', 'evaluation: production-v1', '---',
  '## In-Scope', 'Normalize names.', '## Out-of-Scope', 'Storage.', '## Assumptions', 'ASCII only.',
  '## Requirements', '| REQ-1 | When normalized twice, the name is unchanged | user |',
  '## Evals', '| EVAL-1 | REQ-1 | check names | unit | not run |',
  '## Isolation', 'Disposable worktree at the approved base', '## Circuit breakers', 'Escalate after three attempts',
  '## Definition of Done', 'Require all checks three times', '## Slices', '### Slice 1: Names', '- Goal: Normalize names once', '- Covers: REQ-1',
  '- Model: Claude (sonnet/medium)', '- Review: Antigravity (gemini-4-neon/medium)', '- Fallback: Codex CLI (gpt-6.2-sol/medium)',
  '- Wave: 1 sequential', '- Depends on: none', '- Files: names.js, names.test.js', '- Out of scope: db/',
  '- Accept: Leading space is removed', '- Verify: `ae verify plans/sample.md 1`',
  '- Blast radius: names.js public helper only', '- Rollback: Restore names.js from the base and rerun names.test.js',
  '- Tests: names.test.js', '- Reset: `node names.test.js reset` => clean',
  '- Capability: `node names.test.js normalize` => trimmed', '- Idempotency: `node names.test.js twice` => stable',
  '- Regression: `node names.test.js suite` => all passed', '- Readiness: `node names.test.js release` => ready',
  '- Quality: Public API unchanged', '- Edges: Empty names allowed', '- Errors: Invalid input rejected',
  '- Simplicity: No new dependencies', '- Observability: No names logged', '- Documentation: Public type unchanged',
  '- Promotion: Add names.test.js to the default suite', '- State: PLANNED', '- Evidence: none',
].join('\n');
const note = JSON.stringify(Object.fromEntries(['Quality','Edges','Errors','Simplicity','Observability','Documentation']
  .map(key => [key, 'PASS names.test.js checks ' + key])));
function setup(source = spec, extra = '') {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'edd-test-')));
  const git = (...args: string[]) => execFileSync('git', args, { cwd });
  git('init', '-q');
  mkdirSync(join(cwd, 'plans'));
  const put = (name: string, text: string) => writeFileSync(join(cwd, name), text);
  put(plan, source);
  put('names.js', 'export const trim = s => s.trimStart();');
  put('names.test.js', `
    const fs = require('node:fs'), mode = process.argv[2], dir = process.env.EVAL_TRIAL_DIR;
    if (mode === 'reset') fs.writeFileSync(dir + '/marker', 'clean', {flag:'wx'});
    if (mode === 'normalize') console.log('first-line\\npassword=FAKE_EDD_SECRET\\n' + 'z'.repeat(5000));
    ${extra}
    console.log({reset:'clean', normalize:'trimmed', twice:'stable', suite:'all passed', release:'ready'}[mode]);
  `);
  git('add', 'names.js', 'names.test.js');
  const run = (cmd: string, ...args: string[]) => main([cmd, plan, ...args], { cwd });
  const init = async () => { await run('init'); await run('next'); };
  const finish = async () => { await run('start', '1', '--task-id', 'builder'); await run('finish', '1'); };
  const review = (body = note) => run('review', '1', '--by', 'reviewer', '--note', body);
  const verify = () => run('verify', '1');
  return { cwd, put, run, init, finish, review, verify };
}

test('production lint refuses incomplete, ungraded or ambiguous packages before execution', () => {
  parsePlan(spec, plan);
  for (const line of ['Reset','Capability','Regression','Idempotency','Readiness','Rollback','Blast radius','Promotion','Tests',
    'Quality','Simplicity','Edges','Errors','Documentation','Observability','Covers']) {
    assert.throws(() => parsePlan(spec.replace(new RegExp('^- ' + line + ':.*$', 'm'), ''), plan), /production/i, line);
  }
  for (const bad of [spec.replace('## Assumptions','## Other'), spec.replace('REQ-1 | check', 'REQ-2 | check'),
    spec.replace('Antigravity (gemini-4-neon/medium)', 'CI'), spec.replace('production-v1','production-v2'),
    spec.replace('ae verify plans/sample.md 1', 'true'), spec.replace(' => trimmed',''), spec.replace('=> ready','=> TBD')])
    assert.throws(() => parsePlan(bad, plan), /production/i);
});

test('three isolated successful trials retain full redacted output and evidence', async () => {
  const r = setup();
  await r.init(); await r.finish();
  const result = await r.verify();
  assert.deepEqual([result.verified, result.checked, result.state], [false, true, 'CHECKED'], 'the checks pass first; the review comes after');
  const transcript = readFileSync(String(result.transcript), 'utf8');
  assert.equal(transcript.match(/first-line/g)?.length, 3);
  assert.equal(transcript.match(/^all passed$/gm)?.length, 3);
  assert.doesNotMatch(transcript, /FAKE_EDD_SECRET/);
  assert.match(JSON.stringify(result.evidence), /transcript/);
  const reviewed = await r.review();
  assert.deepEqual([reviewed.verified, reviewed.state], [true, 'VERIFIED']);
  assert.match(JSON.stringify(reviewed.evidence), /transcript/);
});

test('a flaky second trial fails, retains its transcript, and needs fresh review', async () => {
  const r = setup(spec, "if(mode==='suite' && process.env.EVAL_TRIAL==='2') process.exit(1);");
  await r.init(); await r.finish();
  const result = await r.verify();
  assert.equal(result.verified, false);
  assert.match(readFileSync(String(result.transcript),'utf8'), /trial 2.*Regression/);
  await assert.rejects(r.verify);
});

test('a zero exit without the expected assertion fails and mixed failures stop at three', async () => {
  const r = setup(spec.replace('=> stable', '=> different'));
  await r.init(); await r.finish();
  assert.equal((await r.verify()).verified, false);
  await assert.rejects(r.review(), /run ae verify first|READY/, 'no review of a candidate that failed its checks');
  await r.run('start','1'); await r.run('fail','1','--reason','broken implementation');
  await r.finish();
  const fail = await r.verify();
  assert.equal(fail.state,'FAILED');
  await assert.rejects(r.run('start','1'));
});

test('review requires every binary verdict and goes stale on candidate edits', async () => {
  const r = setup();
  await r.init(); await r.finish(); await r.verify();
  for (const invalid of ['looks good', '{}', note.replace('PASS','FAIL')]) await assert.rejects(r.review(invalid), /rubric/i);
  r.put('names.js','changed');
  await assert.rejects(r.review(), /files changed after the check/);
  assert.equal(JSON.parse(readFileSync(join(r.cwd, 'plans/sample.run.json'), 'utf8')).slices['1'].state, 'CHECKED', 'nothing written');
});

test('production refuses untracked leftovers and guarded commands before running any check', async () => {
  const r = setup();
  await r.init(); await r.finish(); r.put('junk.tmp','temp');
  await assert.rejects(r.verify(), /untracked/i);
  const unsafe = setup(spec.replace('node names.test.js suite','git push'));
  await assert.rejects(async () => { await unsafe.init(); await unsafe.finish(); await unsafe.verify(); }, /refused|guard|denied/i);
});

test('lint never launches the plan and rejects legacy plans without breaking legacy parsing', () => {
  const r = setup();
  assert.equal(checkPlan(join(r.cwd,plan)).execution,'not run');
  assert.equal(readFileSync(join(r.cwd,plan),'utf8'),spec);
  for (const model of ['sonnet', 'gemini-4-neon', 'gpt-6.2-sol']) {
    r.put(plan, spec.replace(model + '/medium', model + '/xhigh'));
    assert.throws(() => checkPlan(join(r.cwd,plan)), /ceiling/);
  }
  const legacy = spec.replace('evaluation: production-v1','').replace(/^- Blast radius:[\s\S]*?^- State:/m,'- State:').replace('ae verify plans/sample.md 1','true');
  r.put(plan, legacy);
  assert.equal(parsePlan(legacy,plan).slices[0].production,undefined);
  assert.throws(() => checkPlan(join(r.cwd,plan)),/production-v1/);
});

test('editing a grader cannot reset the failed-attempt counter or inherit a review', async () => {
  const r = setup();
  await r.init(); await r.finish(); await r.verify();
  r.put(plan,readFileSync(join(r.cwd,plan),'utf8').replace('=> trimmed','=> weaker'));
  await assert.rejects(r.review(),/contract changed/);
  await assert.rejects(r.verify(),/contract changed/);
});

test('a zero-exit TAP report with a skipped regression still fails', async () => {
  const r = setup(spec, "if(mode==='suite') console.log('TAP version 13\\n# tests 2\\n# pass 1\\n# skipped 1');");
  await r.init(); await r.finish();
  assert.equal((await r.verify()).verified, false);
});

test('a passing suite is graded on its real output even when a test name looks like a secret', async () => {
  // Raw TAP from this repo's own redaction tests. Its escaped quotes make redact() mask the totals and the expected line.
  const report = readFileSync(new URL('./fixtures/redaction-tap.tap', import.meta.url), 'utf8');
  const r = setup(spec, "if(mode==='suite') { process.stdout.write(fs.readFileSync('suite.tap','utf8')); }");
  r.put('suite.tap', report);
  execFileSync('git', ['add', 'suite.tap'], { cwd: r.cwd });
  await r.init(); await r.finish();
  const result = await r.verify();
  assert.equal(result.checked, true, String(result.output));
  assert.equal((await r.review()).verified, true);
  const transcript = readFileSync(String(result.transcript), 'utf8');
  assert.doesNotMatch(transcript, /A1b2C3d4E5|hunter2/);
  assert.equal(transcript.match(/result=PASS/g)?.length, 15);
});

test('production multi-package plans require a final combined candidate gate', () => {
  const first = spec.slice(spec.indexOf('### Slice 1'));
  const second = first.replace('Slice 1','Slice 2').replace('sample.md 1','sample.md 2').replace('Depends on: none','Depends on: slice 1').replace('Wave: 1 sequential','Wave: 2 integration');
  const combined = spec.replace('mode: quick','mode: standard') + '\n' + second;
  assert.equal(parsePlan(combined,plan).slices.length,2);
  assert.throws(() => parsePlan(combined.replace('2 integration','2 parallel'),plan),/integration/i);
  assert.throws(() => parsePlan(combined.replace('slice 1\n- Files','none\n- Files'),plan),/production/i);
});

test('recovery keeps approved unchanged work and detects edits to owned files', async () => {
  const r = setup();
  await r.init(); await r.finish(); await r.verify(); await r.review();
  assert.deepEqual((await r.run('recover','--apply')).staleEvidence, []);
  r.put('names.js','changed after verification');
  assert.match(JSON.stringify((await r.run('recover')).staleEvidence), /"slice":"1"/);
});

test('untracked trial leftovers fail with a counted attempt and a transcript', async () => {
  const r = setup(spec, "if(mode==='release') fs.writeFileSync('leaked.temp','fixture');");
  await r.init(); await r.finish();
  const result = await r.verify();
  assert.equal(result.verified,false);
  assert.equal(result.failures,1);
  assert.match(readFileSync(String(result.transcript),'utf8'),/untracked/i);
});

test('review evidence may quote passing test statistics or domain terms', async () => {
  const r = setup();
  await r.init(); await r.finish(); await r.verify();
  assert.equal((await r.review(note.replace('checks Quality','reports fail 0 for unknown input'))).state,'VERIFIED');
});

test('preflight sees controls next to an absolute plan outside the current directory', () => {
  const r = setup();
  r.put('harness.config.json','{}');
  mkdirSync(join(r.cwd,'controls'));
  r.put('controls/controls.json', JSON.stringify({ schemaVersion:1, controls: [{ id:'fixture-deny', effect:'deny', claude:['Bash(node names.test.js suite)'] }] }));
  assert.throws(() => checkPlan(join(r.cwd,plan)),/fixture-deny/);
});

test('a reviewer can reject a CHECKED candidate even when an untracked file has appeared since the check', async () => {
  const r = setup();
  await r.init(); await r.finish();
  assert.equal((await r.verify()).state, 'CHECKED');
  r.put('scratch.tmp', 'left by the reviewer session');
  await assert.rejects(r.review(), /untracked/i, 'an approval still needs a clean, unchanged candidate');
  const rejected = await r.run('review', '1', '--by', 'reviewer', '--reject', '--note', 'broken edge case');
  assert.deepEqual([rejected.from, rejected.to, rejected.failures], ['CHECKED', 'READY', 1]);
});
