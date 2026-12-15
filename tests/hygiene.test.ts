// Repo hygiene gates that replace prose rules with checks:
// no type or lint suppressions, every CLI command documented, every plan page fresh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const tracked = (...globs: string[]) => execFileSync('git', ['ls-files', '-z', '--', ...globs], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);

// Built from parts so this file does not match itself.
const SUPPRESSIONS = ['\\b' + ['as', 'any'].join(' ') + '\\b', '@ts-' + 'ignore', '@ts-' + 'expect-error', '@ts-' + 'nocheck', 'eslint-' + 'disable', '#\\s*' + 'noqa', 'type:\\s*' + 'ignore'];
export const suppressionHits = (text: string) => SUPPRESSIONS.filter((p) => new RegExp(p).test(text));

test('no type or lint suppressions in tracked code', () => {
  const hits = tracked('*.ts', '*.js', '*.mjs', '*.py', '*.sh').flatMap((file) =>
    readFileSync(join(ROOT, file), 'utf8').split('\n').flatMap((line, i) => (suppressionHits(line).length ? [`${file}:${i + 1}: ${line.trim().slice(0, 120)}`] : [])));
  assert.deepEqual(hits, [], 'type the value instead of suppressing the checker');
});

test('the suppression gate catches each pattern', () => {
  for (const sample of ['x as' + ' any;', '// @ts-' + 'ignore', '// @ts-' + 'expect-error', '// @ts-' + 'nocheck', '/* eslint-' + 'disable */', 'x = 1  # ' + 'noqa', 'y = 2  # type: ' + 'ignore'])
    assert.equal(suppressionHits(sample).length, 1, sample);
  for (const prose of ['const company = 1; // has anything', '// check if it has any errors', 'whereas any value'])
    assert.deepEqual(suppressionHits(prose), [], prose);
});

test('every CLI command has a row in docs/README.md', () => {
  const commands = [...new Set([...readFileSync(join(ROOT, 'src/cli.ts'), 'utf8').matchAll(/case '([a-z-]+)'/g)].map((m) => m[1]))];
  const docs = readFileSync(join(ROOT, 'docs/README.md'), 'utf8');
  assert.ok(commands.length > 20, `found ${commands.length} commands; the case pattern no longer matches cli.ts`);
  // The name must end at a space or backtick, so `search-vector` does not count as a row for `search`.
  const documented = (c: string) => new RegExp(`\\n\\| \`${c}[ \`]`).test(docs);
  assert.deepEqual(commands.filter((c) => !documented(c)), [], 'add a row for each command to the docs/README.md command table');
  assert.equal(new RegExp(`\\n\\| \`search[ \`]`).test('\n| `search-vector x'), false, 'a longer command name is not a row for a shorter one');
});

test('every plan page is fresh (md-view --check)', () => {
  for (const md of tracked('plans/*.md')) {
    const out = execFileSync(join(ROOT, 'tools/agents/bin/md-view.sh'), ['--check', md], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    assert.match(out, /^fresh:/, `${md}: rebuild with tools/agents/bin/md-view.sh ${md}`);
  }
});
