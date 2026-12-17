import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { documentPage, DOCUMENT_PAGE_DEFAULT, DOCUMENT_PAGE_MAX } from '../src/core.ts';
import { skillBudget, skillMeta, SKILL_DESCRIPTION_MAX, SKILL_BUDGET_CHARS, type SkillSource } from '../src/context.ts';
import { skillsInstall } from '../src/skills.ts';
import { main, SUMMARY_MAX } from '../tools/agents/skills/autonomous-engineering/scripts/ae.ts';
import { journalPath } from '../tools/agents/skills/autonomous-engineering/scripts/journal.ts';

// Context-bloat caps (plans/harness-gap-fixes.md, REQ-8 to REQ-10): reference documents come back one page at a time,
// loaded skill metadata has a budget and a per-description cap, and a worker's finish summary is clipped.
const doc = (content: string) => ({ id: 'd', title: 'D', domain: 'x', sourceUrl: null, content });

test('REQ-8: get_document pages a long document and offset past the end returns empty content', () => {
  const d = doc('a'.repeat(DOCUMENT_PAGE_DEFAULT + 5));
  const first = documentPage(d);
  assert.deepEqual([first.content.length, first.offset, first.totalChars, first.truncated, first.nextOffset], [DOCUMENT_PAGE_DEFAULT, 0, DOCUMENT_PAGE_DEFAULT + 5, true, DOCUMENT_PAGE_DEFAULT]);
  const rest = documentPage(d, first.nextOffset);
  assert.deepEqual([rest.content, rest.truncated, 'nextOffset' in rest], ['aaaaa', false, false]);
  const past = documentPage(d, 99_999);
  assert.deepEqual([past.content, past.truncated, past.totalChars], ['', false, DOCUMENT_PAGE_DEFAULT + 5]);
  assert.equal(documentPage(doc('short')).truncated, false);
  assert.equal(documentPage(d, 0, DOCUMENT_PAGE_MAX).content.length, DOCUMENT_PAGE_DEFAULT + 5);
  assert.throws(() => documentPage(d, -1), /offset must be a whole number/);
  assert.throws(() => documentPage(d, 0, DOCUMENT_PAGE_MAX + 1), /max_chars must be a whole number from 1 to 20000/);
  assert.throws(() => documentPage(d, 0, 0), /max_chars/);
});

test('REQ-9: the skill budget reports used, limit, the largest skills and descriptions over the cap', () => {
  const skill = (name: string, desc: number) => ({ name, chars: name.length + desc });
  const src = (enablement: SkillSource['enablement'], skills: { name: string; chars: number }[]): SkillSource =>
    ({ source: 's', path: '/p', enablement, count: skills.length, chars: skills.reduce((n, s) => n + s.chars, 0), estimatedTokens: 0, skills });
  const atCap = skill('at-cap', SKILL_DESCRIPTION_MAX), over = skill('over-cap', SKILL_DESCRIPTION_MAX + 1);
  const small = skillBudget([src('always', [atCap, over]), src('disabled', [skill('off', 50_000)])]);
  assert.deepEqual([small.limitChars, small.usedChars, small.over], [SKILL_BUDGET_CHARS, atCap.chars + over.chars, false]);
  assert.deepEqual(small.overDescriptionCap, ['over-cap'], 'a description at the cap passes; a disabled source does not count');
  assert.deepEqual(small.largest.map(s => s.name), ['over-cap', 'at-cap']);
  const many = Array.from({ length: 30 }, (_, i) => skill(`s${i}`, 400 + i));
  const big = skillBudget([src('enabled', many.slice(0, 15)), src('unknown', many.slice(15))]);
  assert.equal(big.over, true);
  assert.deepEqual(big.largest.map(s => s.name), ['s29', 's28', 's27', 's26', 's25']);
});

async function skillHome(description: string) {
  const base = await mkdtemp(join(tmpdir(), 'harness-caps-')), root = join(base, 'root'), home = join(base, 'home'), source = join(base, 'source');
  await mkdir(root); await mkdir(join(source, 'wordy'), { recursive: true });
  await writeFile(join(source, 'wordy/SKILL.md'), `---\nname: wordy\ndescription: ${description}\n---\nBody\n`);
  return { root, home, source };
}

test('REQ-9: skills install refuses a description over the cap, names the skill and its length, also with --replace', async () => {
  const over = await skillHome('x'.repeat(SKILL_DESCRIPTION_MAX + 1));
  for (const replace of [false, true])
    await assert.rejects(skillsInstall(over.root, ['wordy'], { home: over.home, source: over.source, replace }), new RegExp(`wordy: its description is ${SKILL_DESCRIPTION_MAX + 1} chars; the cap is ${SKILL_DESCRIPTION_MAX}`));
  await assert.rejects(readdir(join(over.home, '.agents/skills/wordy')), { code: 'ENOENT' });
  const at = await skillHome('x'.repeat(SKILL_DESCRIPTION_MAX));
  assert.equal((await skillsInstall(at.root, ['wordy'], { home: at.home, source: at.source }))[0].action, 'installed');
});

test('REQ-9: every harness skill description fits the cap', async () => {
  const dir = join(import.meta.dirname, '..', 'tools/agents/skills');
  for (const name of await readdir(dir)) {
    let text: string;
    try { text = await readFile(join(dir, name, 'SKILL.md'), 'utf8'); } catch { continue; }
    const n = (skillMeta(text).description ?? '').length;
    assert.ok(n <= SKILL_DESCRIPTION_MAX, `${name}: ${n} chars`);
  }
});

test('REQ-10: ae finish clips a long worker summary before the journal stores it', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ae-caps-')));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  mkdirSync(join(dir, 'plans'));
  const plan = join(dir, 'plans', 'p.md');
  writeFileSync(plan, ['---', 'kind: plan', 'title: t', 'status: active', 'updated: 2026-12-16', 'planner: multi-agent-slice-planner', 'mode: standard', '---', 'Summary: test', '',
    '## Slices', '### Slice 1: s1', '- Goal: goal 1', '- Model: Codex (gpt-6.1-sol/medium)', '- Review: Claude (opus/medium)', '- Fallback: Codex (gpt-6-astra/medium)',
    '- Wave: 1 sequential', '- Depends on: none', '- Files: f1.txt', '- Out of scope: src/', '- Accept: accept 1', '- Verify: `test -f f1.txt`', '- State: PLANNED', '- Evidence: none',
    '', '## Open', '- none', ''].join('\n'));
  writeFileSync(join(dir, 'f1.txt'), 'v1\n');
  let t = Date.UTC(2026, 11, 16, 9);
  const run = (...argv: string[]) => main(argv, { cwd: dir, now: () => new Date((t += 1000)) }) as Promise<any>;
  await run('init', plan); await run('next', plan);
  await run('start', plan, '1', '--provider', 'codex', '--model', 'gpt-6.1-sol', '--effort', 'medium');
  await run('finish', plan, '1', '--summary', 'w'.repeat(SUMMARY_MAX * 3));
  const stored = JSON.parse(readFileSync(journalPath(plan), 'utf8')).slices['1'].attempts.at(-1).summary as string;
  assert.ok(stored.length <= SUMMARY_MAX + 40, `stored ${stored.length} chars`);
  assert.match(stored, /^w+ \[clipped: 3000 chars, kept 1000\]$/);
});
