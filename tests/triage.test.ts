import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diffInput, FAST_MAX_FILES, FAST_MAX_LINES, parseCli, pathRisks, triage } from '../tools/agents/skills/multi-agent-planning/scripts/triage.ts';

// Fast-path triage (plans/harness-gap-fixes.md, REQ-10): a small, low-risk task skips the preflight batch and the plan
// file; anything over a threshold, with a risk tag or a risky path, or with an open requirement takes the full path.
const SCRIPT = join(import.meta.dirname, '..', 'tools/agents/skills/multi-agent-planning/scripts/triage.ts');

test('REQ-10: a single small file with no risk takes the fast path and skips preflight and slicing', () => {
  const t = triage({ files: 1, lines: 40, paths: ['src/format.ts'] });
  assert.equal(t.path, 'fast');
  assert.deepEqual(t.skip, ['grill-me', 'preflight batch', 'plans/<slug>.md and slicing']);
  assert.match(t.steps.join(' | '), /^execute \| verify: .* \| light review: .* \| ship: RED actions .* still ask the user$/);
  assert.deepEqual([t.thresholds.maxFiles, t.thresholds.maxLines], [2, 150]);
});

test('REQ-10: each threshold, risk tag, risky path, or open requirement forces the full path with a reason', () => {
  assert.equal(triage({ files: FAST_MAX_FILES, lines: FAST_MAX_LINES }).path, 'fast', 'the limits are inclusive');
  const cases: [Parameters<typeof triage>[0], RegExp][] = [
    [{ files: FAST_MAX_FILES + 1, lines: 10 }, /3 files > 2/],
    [{ files: 1, lines: FAST_MAX_LINES + 1 }, /151 changed lines > 150/],
    [{ files: 1, lines: 5, risks: ['auth'] }, /risk: auth/],
    [{ files: 1, lines: 5, paths: ['db/migrations/0042_add.sql'] }, /risk: migration, schema/],
    [{ files: 1, lines: 2, paths: ['knowledge/core.md'] }, /risk: policy/],
    [{ files: 1, lines: 1, paths: ['package.json'] }, /risk: deps/],
    [{ files: 1, lines: 5, unclear: true }, /grill-me first/],
  ];
  for (const [input, why] of cases) {
    const t = triage(input);
    assert.equal(t.path, 'full', JSON.stringify(input));
    assert.match(t.reasons.join('; '), why);
    assert.deepEqual(t.skip, []);
    assert.equal(t.steps[0].startsWith('preflight batch'), true);
  }
  assert.deepEqual(pathRisks(['src/auth/session.ts', '.env.local', '.github/workflows/ci.yml']).sort(), ['auth', 'deploy', 'secrets']);
  assert.throws(() => triage({ files: 1, lines: 1, risks: ['vibes'] }), /unknown risk vibes/);
  assert.throws(() => triage({ files: -1, lines: 1 }), /--files must be a whole number/);
  assert.throws(() => triage({ files: NaN, lines: 1 }), /--files must be a whole number/);
});

test('REQ-10: --diff re-checks the real change, untracked files included, and a task that grew takes the full path', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'triage-')));
  const git = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('init', '-q');
  writeFileSync(join(dir, 'a.ts'), 'export const a = 1;\n');
  git('add', '.'); git('-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'base');
  writeFileSync(join(dir, 'a.ts'), 'export const a = 2;\n');
  writeFileSync(join(dir, 'b.ts'), 'export const b = 1;\nexport const c = 2;\n');
  assert.deepEqual(diffInput(dir), { files: 2, lines: 4, paths: ['a.ts', 'b.ts'] });
  const run = (...a: string[]) => spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', SCRIPT, ...a], { cwd: dir, encoding: 'utf8' });
  assert.equal(JSON.parse(run('--diff').stdout).path, 'fast');
  writeFileSync(join(dir, 'schema.sql'), 'create table t (id int);\n');
  const grown = JSON.parse(run('--diff').stdout);
  assert.equal(grown.path, 'full');
  assert.match(grown.reasons.join('; '), /3 files > 2.*risk: schema/);
  const bad = run('--files', 'x', '--lines', '1');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /--files must be a whole number/);
});

function repoWith(files: Record<string, string | Buffer>) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'triage-')));
  const git = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('init', '-q');
  for (const [f, body] of Object.entries(files)) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), body); }
  git('add', '.'); git('-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'base');
  return dir;
}

test('REQ-10: --diff sees deletions, both sides of a rename, binary files, odd names and schema folders', () => {
  const del = repoWith({ 'notes.txt': 'a\n' });
  rmSync(join(del, 'notes.txt'));
  const d = diffInput(del);
  assert.deepEqual([d.files, d.risks], [1, ['deletion']]);
  assert.match(triage(d).reasons.join('; '), /risk: deletion/);
  const ren = repoWith({ 'package.json': '{}\n' });
  renameSync(join(ren, 'package.json'), join(ren, 'old.txt'));
  const r = diffInput(ren);
  assert.deepEqual(r.paths!.sort(), ['old.txt', 'package.json'], 'no "old => new" form: each path is checked');
  assert.deepEqual(triage(r).risks.sort(), ['deletion', 'deps']);
  const bin = repoWith({ 'a.png': Buffer.from([0, 1, 2, 0]) });
  writeFileSync(join(bin, 'a.png'), Buffer.from([0, 9, 9, 0, 7]));
  writeFileSync(join(bin, '-odd name.bin'), Buffer.from([0, 0, 0]));
  const b = diffInput(bin);
  assert.deepEqual([b.files, b.lines, b.binary], [2, 0, 2]);
  const bt = triage(b);
  assert.equal(bt.path, 'full');
  assert.match(bt.reasons.join('; '), /2 binary file\(s\): size unknown/);
  assert.deepEqual(pathRisks(['prisma/schema/user.prisma', 'src/schemas/user.ts', 'schema.graphql']), ['schema']);
  assert.deepEqual(pathRisks(['src/format.ts']), []);
});

test('REQ-10: the CLI refuses unknown flags, missing values and mixed modes', () => {
  assert.throws(() => parseCli(['--risks', 'auth', '--files', '1', '--lines', '1']), /unknown flag --risks/);
  assert.throws(() => parseCli(['--files', '1', '--lines', '1', '--path', 'knowledge/core.md']), /unknown flag --path/);
  assert.throws(() => parseCli(['--files', '', '--lines', '1']), /--files needs a value/);
  assert.throws(() => parseCli(['--files', '1', '--lines']), /--lines needs a value/);
  assert.throws(() => parseCli(['--files', '--lines', '1']), /--files needs a value/);
  assert.throws(() => parseCli(['--files', '1']), /--files and --lines are required/);
  assert.throws(() => parseCli(['--diff', '--files', '1']), /not both/);
  assert.deepEqual(parseCli(['--diff', '--risk', 'auth']).values, { '--risk': 'auth' });
  const dir = repoWith({ 'a.ts': '1\n' });
  writeFileSync(join(dir, 'a.ts'), '2\n');
  const out = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', SCRIPT, '--diff', '--risk', 'auth'], { cwd: dir, encoding: 'utf8' });
  const t = JSON.parse(out.stdout);
  assert.deepEqual([t.path, t.risks], ['full', ['auth']], 'a --risk tag adds to what the diff found');
  const bad = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', SCRIPT, '--files', '1', '--lines', '1', '--risks', 'auth'], { cwd: dir, encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /unknown flag --risks/);
});

test('REQ-10: --diff counts changed lines, not file size: one edit in a 500-line file is 2 lines and stays fast', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'triage-size-')));
  const git = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('init', '-q');
  const body = Array.from({ length: 500 }, (_, i) => `export const v${i} = ${i};`);
  writeFileSync(join(dir, 'big.ts'), body.join('\n') + '\n');
  git('add', '.'); git('-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'base');
  body[250] = 'export const v250 = -1;';
  writeFileSync(join(dir, 'big.ts'), body.join('\n') + '\n');
  const d = diffInput(dir);
  assert.deepEqual(d, { files: 1, lines: 2, paths: ['big.ts'] }, 'one line removed plus one added');
  assert.equal(triage(d).path, 'fast');
});
