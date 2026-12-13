import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assignWave, diffTables, loadTable, primaryShares, providerOf, refErrors, render, reviewerFor, spliceTiers, staleness, validateTable } from '../tools/agents/skills/multi-agent-planning/scripts/routing.ts';
import type { Size, Table } from '../tools/agents/skills/multi-agent-planning/scripts/routing.ts';
import { familyOf, isUnavailable, parseModelRef, resolveTarget } from '../tools/agents/skills/autonomous-engineering/scripts/dispatch.ts';
import { DEFAULT_POLICY } from '../tools/agents/skills/autonomous-engineering/scripts/usage.ts';

// The routing table is one JSON file; these tests keep every other copy and rule in line with it.
const ROOT = join(import.meta.dirname, '..'), SK = join(ROOT, 'tools/agents/skills');
const T = loadTable(), read = (p: string) => readFileSync(join(SK, p), 'utf8');
const prov = (s: string) => providerOf(parseModelRef(s));
const routable = Object.entries(T.providers).filter(([, p]) => p.status === 'routable').map(([k]) => k);
const clone = (): Table => JSON.parse(JSON.stringify(T));

test('the table is valid: every routed model maps to a routable provider, its adapter, a listed model, and a listed effort', () => {
  assert.deepEqual(validateTable(T), []);
});

test('adapter check rejects what the host cannot run', () => {
  assert.match(refErrors('Grok (default)', T).join(), /disabled/);
  assert.match(refErrors('Codex (gpt-6.1-sol/medium)', T).join(), /only through the CLI route/);
  assert.match(refErrors('Codex CLI (gpt-6-luna/medium)', T).join(), /not configured/);
  assert.match(refErrors('Antigravity (gemini-4-hydrogen/low)', T).join(), /not configured/, 'Hydrogen is not routed (user 2026-12-13)');
  assert.match(refErrors('Antigravity (gemini-4-carbon/xhigh)', T).join(), /effort "xhigh" is not listed/);
  assert.match(refErrors('Antigravity (gemini-4-neon)', T).join(), /name an effort/);
  assert.deepEqual(refErrors('Grok Build (Auto)', T), []);
});

test('every T3-routed entry resolves to a live provider in the 2026-12-13 discovery fixture', () => {
  const caps = JSON.parse(readFileSync(join(ROOT, 'tests/fixtures/caps-2026-12-13.json'), 'utf8'));
  const all = new Set([...T.rows.flatMap(r => [r.primary, r.fallback, ...r.wave]), ...Object.values(T.review.chains).flat(), ...T.replacement_pool]);
  for (const text of all) {
    if (text === 'none' || text === 'CI') continue;
    const ref = parseModelRef(text), r = resolveTarget(ref, { caps, host: 't3' });
    if (ref.cli) { assert.equal((r as { dispatch: string }).dispatch, 'handoff', `${text}: the Codex CLI route is a lead handoff`); continue; }
    assert.ok(!isUnavailable(r), `${text}: ${isUnavailable(r) ? r.reason : ''}`);
    assert.equal((r as { dispatch: string }).dispatch, 't3-delegate', text);
  }
});

test('no monopoly: no provider holds half the primaries, three or more providers lead a row, and every routable provider has work', () => {
  const shares = primaryShares(T), rows = T.rows.length;
  for (const [p, n] of Object.entries(shares)) assert.ok(n / rows < 0.5, `${p} holds ${n} of ${rows} primaries`);
  assert.ok(Object.keys(shares).length >= 3, `only ${Object.keys(shares).join(', ')} lead a row`);
  for (const p of routable) {
    assert.ok(T.rows.some(r => prov(r.primary) === p || (r.fallback !== 'none' && prov(r.fallback) === p)), `${p} is neither a primary nor a fallback`);
    assert.ok(T.rows.filter(r => r.wave.some(w => prov(w) === p)).length >= 2, `${p} is in fewer than two waves`);
  }
});

test('validateTable refuses a monopoly, a provider with no work, a bad date, CI or a person on a mid chain, and a typo', () => {
  const mono = clone();
  for (const r of mono.rows) { r.primary = 'Claude (opus/medium)'; r.wave = []; r.fallback = 'Antigravity (gemini-4-carbon/low)'; }
  const errs = validateTable(mono).join('\n');
  assert.match(errs, /monopoly: Claude/);
  assert.match(errs, /routable provider (Codex|Grok Build) is neither a primary nor a fallback/);
  const date = clone(); date.last_verified = '2026-12-32';
  assert.match(validateTable(date).join(), /not a real YYYY-MM-DD date/);
  assert.equal(staleness(date).stale, true, 'an unreadable date counts as stale');
  for (const who of ['CI', 'user']) {
    const t = clone(); t.review.chains.mid = [who, ...t.review.chains.mid];
    assert.ok(validateTable(t).some(e => e.startsWith('review mid')), `${who} on the mid chain must be refused`);
    assert.notEqual(reviewerFor('Grok Build (Auto)', 'mid', t), who, `${who} never reviews a mid slice`);
  }
  const typo = clone(); typo.rows[0].fallback = 'Claude (opus/high';
  assert.match(validateTable(typo).join(), /Cannot parse model text/);
  assert.doesNotThrow(() => primaryShares(typo));
});

test('every fallback comes from another provider than its primary', () => {
  for (const r of T.rows) if (r.fallback !== 'none') assert.notEqual(prov(r.fallback), prov(r.primary), r.id);
  const t = clone(); t.rows[0].fallback = t.rows[0].primary.replace('/low', '/medium');
  assert.match(validateTable(t).join(), /shares the primary's provider/);
});

test('cross-provider review: every builder in every mid or strong row gets a reviewer from another provider and family', () => {
  for (const r of T.rows.filter(x => x.size !== 'cheap')) {
    for (const b of new Set([r.primary, ...r.wave, ...(r.fallback === 'none' ? [] : [r.fallback])])) {
      const rv = reviewerFor(b, r.size, T);
      assert.ok(rv, `${r.id}: no reviewer for ${b}`);
      assert.notEqual(prov(rv!), prov(b), `${r.id}: ${b} reviewed by ${rv}`);
      const bf = familyOf(parseModelRef(b)), rf = familyOf(parseModelRef(rv!));
      if (bf && rf) assert.notEqual(rf, bf, `${r.id}: ${b} and ${rv} are both ${bf}`);
    }
  }
  // the Claude family on the Google pool is still Claude: its reviewer is neither Antigravity nor Claude
  const rv = reviewerFor('Antigravity (claude-opus-5-5/high)', 'strong', T)!;
  assert.equal(prov(rv), 'Codex');
});

test('every named model and effort in the table meets the row size on the approved tiers', () => {
  const tiers = read('multi-agent-planning/references/model-tiers.md');
  const rank: Record<string, number> = { cheap: 1, mid: 2, strong: 3 };
  const tierOf = (id: string, effort: string) => {
    const m = new RegExp(`^\\| \\w+ \\| ${id.replace(/[.]/g, '\\.')}(?: \\([^|]*\\))? \\| ${effort} \\| \\d+ \\| (cheap|mid|strong) \\|`, 'm').exec(tiers);
    return m?.[1];
  };
  const claudeId: Record<string, string> = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-5', opus: 'claude-opus-5-5', fable: 'claude-fable-5-2' };
  const check = (text: string, size: Size, where: string) => {
    const ref = parseModelRef(text);
    if (ref.mode === 'auto' || ref.agent === 'CI') return; // Grok Build stays Auto (D6); CI is deterministic
    const id = ref.mode === 'tier' ? claudeId[ref.tier!] : ref.modelId!;
    const tier = tierOf(id, ref.effort!);
    assert.ok(tier, `${where}: ${text} has no row in Tiers`);
    assert.ok(rank[tier!] >= rank[size], `${where}: ${text} is ${tier}, below ${size}`);
  };
  for (const r of T.rows) for (const x of [r.primary, ...r.wave, ...(r.fallback === 'none' ? [] : [r.fallback])]) check(x, r.size, r.id);
  for (const [size, chain] of Object.entries(T.review.chains)) for (const x of chain) check(x, size as Size, `review ${size}`);
});

test('no contradictions: model-tiers.md shows exactly the generated table, and no doc keeps an old default', () => {
  const tiers = read('multi-agent-planning/references/model-tiers.md');
  assert.equal(tiers, spliceTiers(tiers, render(T)), 'model-tiers.md is out of date: run routing.ts render --write');
  const docs = ['multi-agent-planning/SKILL.md', 'multi-agent-planning/references/routing.md', 'multi-agent-planning/references/model-tiers.md',
    'multi-agent-planning/references/slice-format.md', 'multi-agent-planning/references/examples.md', 'subagent-budget/SKILL.md', 'html-explainer/SKILL.md'];
  const banned = [/`Codex \(model-id\/effort\)`/, /Codex \(gpt-6\.[12]-(?:terra|sol)\//, /Cursor \(auto\)`\./, /Claude \(opus\/high, fresh session\)/,/Claude starting points/, /Cross-provider starting points/, /Main volume worker/, /Routing table \(release/, /\| Task \| Default \|/,
    /start(?:s)? at `Claude \((?:opus|sonnet|haiku)/, /Lead architect/];
  for (const d of docs) for (const b of banned) assert.doesNotMatch(read(d), b, `${d} still says ${b}`);
  for (const d of ['multi-agent-planning/SKILL.md', 'multi-agent-planning/references/routing.md', 'subagent-budget/SKILL.md'])
    assert.match(read(d), /routing-table\.json|routing\.ts/, `${d} must point at the single source`);
});

test('the engine replacement pool is the table pool and spans at least three providers', () => {
  assert.deepEqual(DEFAULT_POLICY.pool, T.replacement_pool);
  assert.ok(new Set(T.replacement_pool.map(prov)).size >= 3);
});

test('a wave of same-type slices spreads across providers and skips a provider that is down', () => {
  const wave = [1, 2, 3].map(n => ({ id: String(n), task: 'scoped-code' }));
  const a = assignWave(wave, T);
  assert.equal(new Set(a.map(x => prov(x.model!))).size, 3, JSON.stringify(a));
  for (const x of a) assert.notEqual(prov(x.reviewer!), prov(x.model!));
  const down = assignWave(wave, T, ['Antigravity']);
  assert.ok(down.every(x => prov(x.model!) !== 'Antigravity' && prov(x.reviewer!) !== 'Antigravity'), JSON.stringify(down));
  // a builder whose only reviewers are down is skipped, never returned with reviewer null
  const noReviewer = assignWave([{ id: '1', task: 'scoped-code' }], T, ['Codex', 'Claude']);
  assert.ok(noReviewer[0].model && noReviewer[0].reviewer, JSON.stringify(noReviewer));
  assert.equal(prov(assignWave([{ id: '1', task: 'ui' }], T, ['cursor'])[0].model!) === 'Grok Build', false, 'aliases such as cursor name Grok Build');
  assert.throws(() => assignWave(wave, T, ['Nobody']), /unknown provider/);
  const none = assignWave([{ id: '1', task: 'risk' }], T, ['Claude', 'Antigravity']);
  assert.equal(none[0].model, null);
  assert.match(none[0].reason, /BLOCKED/);
  assert.throws(() => assignWave([{ id: '1', task: 'nope' }], T), /no routing row/);
});

test('staleness: past stale_after_days the check says STALE', () => {
  const d = new Date(Date.parse(`${T.last_verified}T00:00:00Z`) + (T.stale_after_days + 1) * 86_400_000);
  assert.equal(staleness(T, d).stale, true);
  assert.equal(staleness(T, new Date(`${T.last_verified}T12:00:00Z`)).stale, false);
  assert.ok(T.sources.length >= 3 && /^\d{4}-\d{2}-\d{2}$/.test(T.last_verified));
});

test('diff shows each proposed row change with its basis, for the refresh approval step', () => {
  const next = clone(); next.rows[0].primary = 'Claude (haiku/medium)'; next.rows[0].basis = 'test basis';
  next.rows.push({ ...next.rows[0], id: 'new-row' });
  const d = diffTables(T, next);
  assert.ok(d.some(l => l.startsWith(`~ ${T.rows[0].id}.primary`) && l.includes('test basis')), d.join('\n'));
  assert.ok(d.some(l => l.startsWith('+ new-row')));
  assert.deepEqual(diffTables(T, clone()), []);
});

test('heavy work is Claude, which delegates: strong rows are Claude-built and reviewed by another provider; mid rows are not Claude-led', () => {
  for (const r of T.rows.filter(r => r.size === 'strong')) assert.equal(providerOf(parseModelRef(r.primary)), 'Claude', r.id);
  for (const r of T.rows.filter(r => r.size === 'mid')) assert.notEqual(providerOf(parseModelRef(r.primary)), 'Claude', r.id);
  assert.equal(reviewerFor('Claude (fable/high)', 'strong', T), 'Codex CLI (gpt-6.3-astra/high)');
});

test('assign keeps strong work on Claude even when Claude already has wave load; it moves only when Claude is down', () => {
  const a = assignWave([{ id: '1', task: 'scoped-code' }, { id: '2', task: 'scoped-code' }, { id: '3', task: 'architecture' }], T);
  assert.equal(providerOf(parseModelRef(a[2].model!)), 'Claude');
  const b = assignWave([{ id: '3', task: 'architecture' }], T, ['Claude']);
  assert.equal(providerOf(parseModelRef(b[0].model!)), 'Codex');
  const c = assignWave([{ id: '4', task: 'risk' }], T, ['Claude']);
  assert.match(c[0].reason, /Fallback/);
});
