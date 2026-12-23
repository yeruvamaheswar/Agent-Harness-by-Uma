import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isUnavailable, parseModelRef, resolveTarget, escalate, chooseTarget, intensity } from '../tools/agents/skills/autonomous-engineering/scripts/dispatch.ts';
import type { Caps, Target, Unavailable } from '../tools/agents/skills/autonomous-engineering/scripts/dispatch.ts';
import { rankOf, parsePolicy, DEFAULT_POLICY } from '../tools/agents/skills/autonomous-engineering/scripts/usage.ts';

// Trimmed from a real T3 orchestrator_capabilities output, 2026-10-25.
const eff = (values: string[], d: string) => [{ id: 'effort', values, default: d }];
const caps = (): Caps => ({ providers: [
  { providerInstanceId: 'codex', driverKind: 'codex', models: [{ id: 'gpt-6.1-sol' }, { id: 'gpt-6-sol', options: [{ id: 'reasoningEffort', values: ['low', 'medium', 'high'] }] }], canRunChildTask: true, constraints: [] },
  { providerInstanceId: 'claudeAgent', driverKind: 'claudeAgent', models: [
    { id: 'claude-opus-5-5', options: [...eff(['low', 'medium', 'high', 'xhigh', 'max'], 'medium'), { id: 'fastMode', values: [false, true] }] },
    { id: 'claude-sonnet-5-5', options: eff(['low', 'medium', 'high', 'xhigh', 'max'], 'high') },
    { id: 'claude-haiku-5-5', options: eff(['low', 'medium', 'high'], 'medium') },
  ], canRunChildTask: true, constraints: [] },
  { providerInstanceId: 'cursor', driverKind: 'cursor', models: [{ id: 'default', label: 'Auto' }, { id: 'grok-4.7' }], canRunChildTask: true, constraints: [] },
  { providerInstanceId: 'grok', driverKind: 'grok', models: [{ id: 'grok-4.7' }], canRunChildTask: true, constraints: [] },
  { providerInstanceId: 'antigravity', driverKind: 'antigravity', models: [{ id: 'gemini-3.8-flash-low' }, { id: 'gemini-3.8-flash-high' }], canRunChildTask: true, constraints: [] },
  { providerInstanceId: 'opencode', driverKind: 'opencode', models: [], canRunChildTask: false, constraints: ['Provider instance is disabled.'] },
] });
const t3 = { caps: caps(), host: 't3' };
const res = (text: string, o = t3) => resolveTarget(parseModelRef(text), o) as Target;

test('parseModelRef: every contract form', () => {
  assert.deepEqual(parseModelRef('Claude (opus/high)'), { agent: 'Claude', mode: 'tier', tier: 'opus', effort: 'high', extras: [], label: 'Claude (opus/high)' });
  assert.deepEqual(parseModelRef('Claude (opus/high, fresh session)').extras, ['fresh session']);
  assert.equal(parseModelRef('Codex (auto)').mode, 'auto');
  assert.equal(parseModelRef('Cursor (auto)').mode, 'auto');
  assert.equal(parseModelRef('Grok (default)').mode, 'default');
  const u = parseModelRef('Codex (gpt-x, unverified)');
  assert.equal(u.modelId, 'gpt-x'); assert.equal(u.unverified, true);
  assert.equal(parseModelRef('user').agent, 'user');
  assert.equal(parseModelRef('CI').agent, 'CI');
  assert.throws(() => parseModelRef('Gemini (pro)'), /Cannot parse model text "Gemini \(pro\)"/);
  assert.throws(() => parseModelRef('Claude (opus/)'), /Cannot parse Claude model/);
  assert.throws(() => parseModelRef('Codex ()'), /empty parentheses/);
});

test('Claude tiers resolve to listed ids with options.effort', () => {
  for (const [text, id, effort] of [['Claude (opus/high)', 'claude-opus-5-5', 'high'], ['Claude (sonnet/medium)', 'claude-sonnet-5-5', 'medium'], ['Claude (haiku/medium)', 'claude-haiku-5-5', 'medium']]) {
    const r = res(text);
    assert.equal(r.dispatch, 't3-delegate'); assert.equal(r.providerInstanceId, 'claudeAgent');
    assert.equal(r.model, id); assert.deepEqual(r.options, [{ id: 'effort', value: effort }]);
  }
});

test('Codex, Cursor, Grok auto/default never override the model (DEC-8)', () => {
  const c = res('Codex (auto)'); assert.equal(c.providerInstanceId, 'codex'); assert.equal(c.model, undefined); assert.equal(c.options, undefined);
  const u = res('Cursor (auto)'); assert.equal(u.providerInstanceId, 'cursor'); assert.equal(u.model, 'default');
  const g = res('Grok (default)'); assert.equal(g.providerInstanceId, 'grok'); assert.equal(g.model, undefined);
  const gb = res('Grok Build (Auto)'); assert.equal(gb.providerInstanceId, 'cursor'); assert.equal(gb.model, 'default'); assert.equal(gb.label, 'Grok Build (Auto)');
  const gn = parseModelRef('Grok Build (gemini-4-neon/medium)'); assert.equal(gn.agent, 'Cursor'); assert.equal(gn.modelId, 'gemini-4-neon'); assert.equal(gn.effort, 'medium');
  assert.equal(res('user').dispatch, 'user'); assert.equal(res('CI').dispatch, 'ci');
});

test('unlisted tier, effort, or model; unverified model', () => {
  const noHaiku = caps(); noHaiku.providers[1].models.pop();
  const r = resolveTarget(parseModelRef('Claude (haiku/medium)'), { caps: noHaiku, host: 't3' }) as Unavailable;
  assert.equal(r.unavailable, true); assert.match(r.reason, /no haiku model/);
  const blocked = resolveTarget(parseModelRef('Claude (haiku/xhigh)'), { host: 't3', caps: caps() }) as Unavailable;
  assert.equal(blocked.unavailable, true); assert.match(blocked.reason, /ceiling/);
  assert.equal((resolveTarget(parseModelRef('Codex (gpt-x)'), t3) as Unavailable).unavailable, true);
  const v = res('Codex (gpt-x, unverified)'); assert.equal(v.model, 'gpt-x'); assert.match(v.notes[0], /unverified/);
  assert.equal(res('Codex (gpt-6-sol)').model, 'gpt-6-sol');
});

test('constrained or disabled provider is unavailable with its reason', () => {
  const c = caps(); c.providers[0].constraints = ['quota exhausted'];
  assert.match((resolveTarget(parseModelRef('Codex (auto)'), { caps: c, host: 't3' }) as Unavailable).reason, /quota exhausted/);
  const d = caps(); d.providers[0].canRunChildTask = false;
  assert.match((resolveTarget(parseModelRef('Codex (auto)'), { caps: d, host: 't3' }) as Unavailable).reason, /cannot run child tasks/);
});

test('no caps: claude-code runs Claude natively; others hand off', () => {
  const n = resolveTarget(parseModelRef('Claude (sonnet/medium)'), { host: 'claude-code' }) as Target;
  assert.equal(n.dispatch, 'native-subagent'); assert.equal(n.model, 'sonnet');
  assert.equal((resolveTarget(parseModelRef('Codex (auto)'), { host: 'claude-code' }) as Target).dispatch, 'handoff');
  assert.equal((resolveTarget(parseModelRef('Claude (opus/high)'), { host: 'other' }) as Target).dispatch, 'handoff');
});

test('escalation ladder: effort up to high, then next tier at medium, never max', () => {
  const lab = (t: string, f: number) => escalate(parseModelRef(t), f)?.label ?? null;
  assert.equal(lab('Claude (sonnet/medium)', 0), 'Claude (sonnet/medium)');
  assert.equal(lab('Claude (sonnet/medium)', 1), 'Claude (sonnet/high)');
  assert.equal(lab('Claude (sonnet/medium)', 2), 'Claude (opus/medium)');
  assert.equal(lab('Claude (sonnet/medium)', 3), 'Claude (opus/high)');
  assert.equal(lab('Grok Build (gemini-4-neon/medium)', 1), 'Grok Build (gemini-4-neon/high)');
  assert.equal(lab('Claude (sonnet/medium)', 4), 'Claude (fable/medium)');
  assert.equal(lab('Claude (sonnet/medium)', 5), 'Claude (fable/high)');
  assert.equal(lab('Claude (sonnet/medium)', 6), null);
  assert.equal(lab('Claude (haiku/high)', 1), 'Claude (sonnet/medium)');
  assert.equal(lab('Claude (sonnet/high)', 1), 'Claude (opus/medium)');
  assert.equal(lab('Claude (opus/high)', 1), 'Claude (fable/medium)');
  assert.equal(lab('Claude (fable/high)', 1), null);
  assert.equal(lab('Claude (opus/xhigh)', 1), null);
  assert.equal(lab('Claude (fable/xhigh)', 1), null);
  assert.equal(lab('Claude (opus/max)', 1), null);
  assert.equal(lab('Codex (auto)', 1), null);
  assert.equal(lab('Grok (default)', 1), null);
  assert.equal(lab('user', 1), null);
});

test('Claude fable: parses and resolves natively and through caps', () => {
  assert.equal(parseModelRef('Claude (fable/medium)').tier, 'fable');
  const n = resolveTarget(parseModelRef('Claude (fable/medium)'), { host: 'claude-code' }) as Target;
  assert.equal(n.dispatch, 'native-subagent'); assert.equal(n.model, 'fable');
  const c = caps();
  c.providers[1].models.push({ id: 'claude-fable-5-2', options: eff(['low', 'medium', 'high', 'xhigh', 'max'], 'medium') });
  const r = resolveTarget(parseModelRef('Claude (fable/medium)'), { caps: c, host: 't3' }) as Target;
  assert.equal(r.model, 'claude-fable-5-2');
  // The newest listed id of the tier wins, whatever the host's list order.
  const c2 = caps();
  c2.providers[1].models.push({ id: 'claude-fable-5-1', options: eff(['low', 'medium', 'high'], 'medium') });
  c2.providers[1].models.push({ id: 'claude-fable-5-2', options: eff(['low', 'medium', 'high'], 'medium') });
  assert.equal((resolveTarget(parseModelRef('Claude (fable/medium)'), { caps: c2, host: 't3' }) as Target).model, 'claude-fable-5-2');
  // Fable shares the strong rank with opus (same AA tier), so a Fable slice has a replacement rule.
  assert.equal(rankOf(parseModelRef('Claude (fable/medium)'), DEFAULT_POLICY), 3);
  assert.equal(rankOf(parseModelRef('Claude (opus/high)'), DEFAULT_POLICY), 3);
});

test('Claude escalation keeps the unverified marker and extras', () => {
  assert.equal(escalate(parseModelRef('Claude (sonnet/high, unverified)'), 1)?.label, 'Claude (opus/medium, unverified)');
  assert.equal(escalate(parseModelRef('Claude (opus/high, fresh session)'), 1)?.label, 'Claude (fable/medium, fresh session)');
});

test('chooseTarget: Model, escalated, Fallback, handoff', () => {
  const slice = { model: 'Codex (auto)', fallback: 'Claude (opus/high)' };
  const a = chooseTarget(slice, 0, t3);
  assert.equal(a.used, 'model'); assert.equal(a.target.providerInstanceId, 'codex');
  const c = caps(); c.providers[0].constraints = ['disabled'];
  const b = chooseTarget(slice, 0, { caps: c, host: 't3' });
  assert.equal(b.used, 'fallback'); assert.equal(b.target.model, 'claude-opus-5-5');
  assert.equal(b.chain[0].result, 'unavailable'); assert.match(b.chain[0].reason, /disabled/); assert.equal(b.chain[1].result, 'ok');
  const e = chooseTarget({ model: 'Claude (sonnet/medium)', fallback: 'Claude (opus/high)' }, 1, t3);
  assert.equal(e.used, 'escalated'); assert.deepEqual(e.target.options, [{ id: 'effort', value: 'high' }]);
  const f = chooseTarget(slice, 1, t3); // auto cannot escalate
  assert.equal(f.used, 'fallback'); assert.equal(f.chain[0].result, 'exhausted');
  const both = caps(); both.providers[0].canRunChildTask = false; both.providers[1].constraints = ['down'];
  const h = chooseTarget(slice, 0, { caps: both, host: 't3' });
  assert.equal(h.used, 'handoff'); assert.equal(h.target.dispatch, 'handoff'); assert.equal(h.chain.length, 3);
  const n = chooseTarget(slice, 0, { host: 'claude-code' }); // Codex handoff, Claude native
  assert.equal(n.used, 'fallback'); assert.equal(n.target.dispatch, 'native-subagent');
  assert.equal(chooseTarget(slice, 0, { host: 'other' }).used, 'handoff');
  assert.equal(chooseTarget({ model: 'user', fallback: 'CI' }, 0, t3).target.dispatch, 'user');
});

test('intensity is a labeled relative estimate', () => {
  assert.equal(intensity(parseModelRef('Claude (opus/high)')).value, 12);
  assert.equal(intensity(parseModelRef('Claude (haiku/low)')).value, 0.5);
  assert.equal(intensity(parseModelRef('Codex (auto)')).value, 3);
  assert.match(intensity(parseModelRef('Grok (default)')).label, /relative estimate, not measured quota/);
});

test('EVAL-1: Codex (model-id/effort) splits into model and effort; old Codex lines still parse', () => {
  const r = parseModelRef('Codex (gpt-6.1-terra/low)');
  assert.equal(r.modelId, 'gpt-6.1-terra'); assert.equal(r.effort, 'low'); assert.equal(r.mode, 'model'); assert.equal(r.label, 'Codex (gpt-6.1-terra/low)');
  assert.equal(parseModelRef('Codex (gpt-6.1-terra/low, unverified)').unverified, true);
  assert.equal(parseModelRef('Codex (gpt-6-sol)').effort, undefined); // no "/": today's behavior
  assert.equal(parseModelRef('Codex (gpt-6-sol)').modelId, 'gpt-6-sol');
  assert.equal(parseModelRef('Codex (auto)').mode, 'auto');
  assert.equal(parseModelRef('Cursor (auto)').mode, 'auto');
  assert.equal(parseModelRef('Grok (default)').mode, 'default');
  assert.throws(() => parseModelRef('Codex (gpt-6-sol/)'), /Cannot parse Codex model/);
  assert.throws(() => parseModelRef('Codex (a/b/c)'), /Cannot parse Codex model/);
});

test('EVAL-2: a named Codex model sets the advertised effort option, else adds a note', () => {
  const ok = res('Codex (gpt-6-sol/low)');
  assert.equal(ok.model, 'gpt-6-sol'); assert.deepEqual(ok.options, [{ id: 'reasoningEffort', value: 'low' }]); assert.deepEqual(ok.notes, []);
  const blocked = resolveTarget(parseModelRef('Codex (gpt-6-sol/xhigh)'), { host: 't3', caps: caps() }) as Unavailable;
  assert.equal(blocked.unavailable, true); assert.match(blocked.reason, /ceiling/);
  const none = res('Codex (gpt-6.1-sol/low)'); // this model lists no effort option
  assert.equal(none.options, undefined); assert.match(none.notes[0], /not advertised/);
  const c = caps(); c.providers[0].models[1].options = [{ id: 'effort', values: ['low'] }];
  assert.deepEqual((resolveTarget(parseModelRef('Codex (gpt-6-sol/low)'), { caps: c, host: 't3' }) as Target).options, [{ id: 'effort', value: 'low' }]);
  c.providers[0].models[1].options = [{ id: 'reasoning_effort', values: ['low'] }];
  assert.deepEqual((resolveTarget(parseModelRef('Codex (gpt-6-sol/low)'), { caps: c, host: 't3' }) as Target).options, [{ id: 'reasoning_effort', value: 'low' }]);
});

test('EVAL-3: Antigravity (model-id) resolves to the antigravity provider with the model id unchanged', () => {
  const r = parseModelRef('Antigravity (gemini-3.8-flash-low)');
  assert.equal(r.agent, 'Antigravity'); assert.equal(r.mode, 'model'); assert.equal(r.modelId, 'gemini-3.8-flash-low'); assert.equal(r.effort, undefined);
  const t = res('Antigravity (gemini-3.8-flash-low)');
  assert.equal(t.dispatch, 't3-delegate'); assert.equal(t.providerInstanceId, 'antigravity'); assert.equal(t.model, 'gemini-3.8-flash-low'); assert.equal(t.options, undefined);
  const missing = resolveTarget(parseModelRef('Antigravity (gemini-9)'), t3) as Unavailable;
  assert.equal(missing.unavailable, true); assert.match(missing.reason, /not listed for Antigravity/);
  const noProvider = caps(); noProvider.providers = noProvider.providers.filter(p => p.driverKind !== 'antigravity');
  assert.match((resolveTarget(parseModelRef('Antigravity (gemini-3.8-flash-low)'), { caps: noProvider, host: 't3' }) as Unavailable).reason, /provider for Antigravity/);
});

test('EVAL-4: a named Codex model escalates effort only, then returns null; Antigravity returns null', () => {
  const lab = (t: string, f: number) => escalate(parseModelRef(t), f)?.label ?? null;
  assert.equal(lab('Codex (gpt-6-sol/low)', 0), 'Codex (gpt-6-sol/low)');
  assert.equal(lab('Codex (gpt-6-sol/low)', 1), 'Codex (gpt-6-sol/medium)');
  assert.equal(lab('Codex (gpt-6-sol/low)', 2), 'Codex (gpt-6-sol/high)');
  assert.equal(lab('Codex (gpt-6-sol/low)', 3), null);
  assert.equal(lab('Codex (gpt-6-sol/low)', 4), null);
  assert.equal(lab('Codex (gpt-6-sol/xhigh)', 1), null);
  assert.equal(lab('Codex (gpt-6-sol/low, unverified)', 1), 'Codex (gpt-6-sol/medium, unverified)');
  assert.equal(lab('Codex (gpt-6-sol)', 1), null); // no effort to raise
  assert.equal(lab('Antigravity (gemini-3.8-flash-low)', 1), null);
  assert.equal(lab('Claude (sonnet/medium)', 1), 'Claude (sonnet/high)'); // Claude is unchanged
});

test('EVAL-5: a named model missing from the host list is unavailable, and chooseTarget takes Fallback', () => {
  const slice = { model: 'Codex (gpt-9-nova/low)', fallback: 'Claude (sonnet/high)' };
  const a = chooseTarget(slice, 0, t3);
  assert.equal(a.used, 'fallback'); assert.equal(a.chain[0].result, 'unavailable'); assert.match(a.chain[0].reason, /model "gpt-9-nova" is not listed for Codex/);
  const g = chooseTarget({ model: 'Antigravity (gemini-9)', fallback: 'Claude (sonnet/high)' }, 0, t3);
  assert.equal(g.used, 'fallback');
  // a named model at its last effort escalates to nothing, so Fallback runs
  const last = chooseTarget({ model: 'Codex (gpt-6-sol/xhigh)', fallback: 'Claude (sonnet/high)' }, 1, t3);
  assert.equal(last.used, 'fallback'); assert.equal(last.chain[0].result, 'exhausted');
  const next = chooseTarget({ model: 'Codex (gpt-6-sol/low)', fallback: 'Claude (sonnet/high)' }, 1, t3);
  assert.equal(next.used, 'escalated'); assert.deepEqual(next.target.options, [{ id: 'reasoningEffort', value: 'medium' }]);
  // At high, switch to the task fallback.
  const unadv = chooseTarget({ model: 'Codex (gpt-6-sol/high)', fallback: 'Claude (sonnet/high)' }, 1, t3);
  assert.equal(unadv.used, 'fallback'); assert.equal(unadv.chain[0].result, 'exhausted');
  // Stale plans cannot dispatch above high, even on the initial attempt.
  assert.equal(chooseTarget({ model: 'Codex (gpt-6-sol/xhigh)', fallback: 'Claude (sonnet/high)' }, 0, t3).used, 'fallback');
});

test('Codex (auto/effort) is a parse error (review F7)', () => {
  assert.throws(() => parseModelRef('Codex (auto/low)'), /Cannot parse Codex model/);
});

// ---- model matrix replan slice 4: Antigravity effort (D2); slice 10: Codex Sol to high, then Astra (D8) ----
const tl = (values: string[]) => [{ id: 'thought_level', values }];
const agCaps = (): Caps => {
  const c = caps();
  c.providers.find(p => p.driverKind === 'antigravity')!.models = [
    { id: 'gemini-4-neon', options: tl(['low', 'medium', 'high', 'xhigh']) },
    { id: 'gemini-4-carbon', options: tl(['low', 'medium', 'high']) },
    { id: 'gemini-4-hydrogen', options: tl(['low', 'medium', 'high', 'xhigh']) },
    { id: 'claude-opus-5-5', options: tl(['low', 'medium', 'high']) },
    { id: 'gemini-pro-orchestrator' },
  ];
  c.providers.find(p => p.driverKind === 'codex')!.models.push(
    { id: 'gpt-6.2-sol', options: [{ id: 'reasoningEffort', values: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] }] }, // as the Codex host lists them (2026-12-05)
    { id: 'gpt-6.2-astra', options: [{ id: 'reasoningEffort', values: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] }] });
  return c;
};

test('S4: Antigravity (model-id/effort) splits into model and effort; old Antigravity (id) text keeps the whole id', () => {
  const r = parseModelRef('Antigravity (gemini-4-neon/medium)');
  assert.equal(r.agent, 'Antigravity'); assert.equal(r.mode, 'model'); assert.equal(r.modelId, 'gemini-4-neon'); assert.equal(r.effort, 'medium');
  assert.equal(r.label, 'Antigravity (gemini-4-neon/medium)');
  const old = parseModelRef('Antigravity (gemini-3.8-flash-low)');
  assert.equal(old.modelId, 'gemini-3.8-flash-low'); assert.equal(old.effort, undefined);
  assert.throws(() => parseModelRef('Antigravity (gemini-4-neon/)'), /Cannot parse Antigravity model/);
  assert.throws(() => parseModelRef('Antigravity (a/b/c)'), /Cannot parse Antigravity model/);
  assert.throws(() => parseModelRef('nonsense'), /Antigravity \(gemini-4-neon\/medium\)/); // the example names a current model
});

test('S4: resolveTarget sets thought_level for a listed Antigravity effort, else notes it like Codex', () => {
  const o = { caps: agCaps(), host: 't3' };
  const t = resolveTarget(parseModelRef('Antigravity (gemini-4-neon/medium)'), o) as Target;
  assert.equal(t.dispatch, 't3-delegate'); assert.equal(t.model, 'gemini-4-neon'); assert.deepEqual(t.options, [{ id: 'thought_level', value: 'medium' }]); assert.deepEqual(t.notes, []);
  const blocked = resolveTarget(parseModelRef('Antigravity (gemini-4-carbon/xhigh)'), { host: 't3', caps: caps() }) as Unavailable;
  assert.equal(blocked.unavailable, true); assert.match(blocked.reason, /ceiling/);
  // A model the host does not list goes to Fallback. (A listed model never escalates to an unlisted effort:
  // escalate() reads the listed efforts, so it runs out instead; the next test covers that "exhausted" path.)
  const esc = chooseTarget({ model: 'Antigravity (gemini-4-carbon/medium)', fallback: 'Claude (sonnet/high)' }, 1, { caps: caps(), host: 't3' });
  assert.equal(esc.used, 'fallback'); assert.match(esc.chain[0].reason, /not listed/);
});

test('S4: Antigravity escalates thought_level per listed efforts; Codex Sol switches at high', () => {
  const c = agCaps();
  const lab = (t: string, f: number, k: Caps | null = c) => escalate(parseModelRef(t), f, k)?.label ?? null;
  assert.equal(lab('Antigravity (gemini-4-neon/medium)', 1), 'Antigravity (gemini-4-neon/high)');
  assert.equal(lab('Antigravity (gemini-4-neon/medium)', 2), null);
  assert.equal(lab('Antigravity (gemini-4-neon/medium)', 3), null);
  assert.equal(lab('Antigravity (gemini-4-carbon/high)', 1), null); // carbon lists no xhigh
  assert.equal(lab('Antigravity (claude-opus-5-5/high)', 1), null);
  assert.equal(lab('Antigravity (gemini-pro-orchestrator/medium)', 1), null); // lists no effort option
  assert.equal(lab('Antigravity (gemini-4-neon/medium, unverified)', 1), 'Antigravity (gemini-4-neon/high, unverified)');
  assert.equal(lab('Antigravity (gemini-4-neon/medium)', 1, null), 'Antigravity (gemini-4-neon/high)'); // no caps: the generic ladder
  assert.equal(lab('Antigravity (gemini-3.8-flash-low)', 1), null); // old text: no effort to raise
  assert.equal(lab('Codex (gpt-6.2-sol/medium)', 1), 'Codex (gpt-6.2-sol/high)');
  assert.equal(lab('Codex (gpt-6.2-sol/high)', 1), 'Codex (gpt-6.2-astra/medium)');
  assert.equal(lab('Codex (gpt-6.2-sol/high)', 2), 'Codex (gpt-6.2-astra/high)');
  assert.equal(lab('Codex (gpt-6.2-sol/high)', 3), null);
  assert.equal(lab('Codex (gpt-6.2-sol/low)', 3), 'Codex (gpt-6.2-astra/medium)');
  assert.equal(lab('Codex (gpt-6.2-sol/max)', 1), null);
  assert.equal(lab('Codex (gpt-6.2-astra/medium)', 1), 'Codex (gpt-6.2-astra/high)');
  assert.equal(lab('Codex (gpt-6.2-astra/high)', 1), null);
  assert.equal(lab('Codex (gpt-6.2-astra/xhigh)', 1), null);
  assert.equal(lab('Codex (gpt-6.2-astra/max)', 1), null); // never ultra, though the host lists it
  assert.equal(lab('Codex (gpt-6.2-sol/high)', 6), null);
  assert.equal(lab('Codex (gpt-6.2-sol/high)', 7), null);
  assert.equal(lab('Claude (opus/high)', 1), 'Claude (fable/medium)'); // Claude ladder unchanged
  // chooseTarget dispatches the escalated Antigravity effort and the Codex model step
  const o = { caps: c, host: 't3' };
  const a = chooseTarget({ model: 'Antigravity (gemini-4-neon/medium)', fallback: 'Claude (opus/high)' }, 1, o);
  assert.equal(a.used, 'escalated'); assert.equal(a.target.model, 'gemini-4-neon'); assert.deepEqual(a.target.options, [{ id: 'thought_level', value: 'high' }]);
  const b = chooseTarget({ model: 'Antigravity (gemini-4-carbon/high)', fallback: 'Claude (opus/high)' }, 1, o);
  assert.equal(b.used, 'fallback'); assert.equal(b.chain[0].result, 'exhausted');
  const x = chooseTarget({ model: 'Codex (gpt-6.2-sol/high)', fallback: 'Claude (opus/high)' }, 1, o);
  assert.equal(x.used, 'escalated'); assert.equal(x.target.model, 'gpt-6.2-astra'); assert.deepEqual(x.target.options, [{ id: 'reasoningEffort', value: 'medium' }]);
  const y = chooseTarget({ model: 'Codex (gpt-6.2-sol/high)', fallback: 'Claude (opus/high)' }, 2, o);
  assert.equal(y.used, 'escalated'); assert.equal(y.target.model, 'gpt-6.2-astra'); assert.deepEqual(y.target.options, [{ id: 'reasoningEffort', value: 'high' }]);
});

test('S10: Codex Sol skips efforts the caps do not list; no caps prefers current Astra at medium', () => {
  const withSol = (values: string[]): Caps => {
    const c = agCaps();
    c.providers.find(p => p.driverKind === 'codex')!.models.find(m => m.id === 'gpt-6.2-sol')!.options = [{ id: 'reasoningEffort', values }];
    return c;
  };
  const lab = (t: string, f: number, k: Caps | null) => escalate(parseModelRef(t), f, k)?.label ?? null;
  const noTop = withSol(['low', 'medium', 'high']);
  assert.equal(lab('Codex (gpt-6.2-sol/high)', 1, noTop), 'Codex (gpt-6.2-astra/medium)'); // no xhigh or max listed
  assert.equal(lab('Codex (gpt-6.2-sol/medium)', 2, noTop), 'Codex (gpt-6.2-astra/medium)');
  const noX = withSol(['low', 'medium', 'high', 'max']);
  assert.equal(lab('Codex (gpt-6.2-sol/high)', 1, noX), 'Codex (gpt-6.2-astra/medium)');
  assert.equal(lab('Codex (gpt-6.2-sol/high)', 2, noX), 'Codex (gpt-6.2-astra/high)');
  // Without discovery, prefer the current Astra.
  assert.equal(lab('Codex (gpt-6.2-sol/high)', 1, null), 'Codex (gpt-6.3-astra/medium)');
  assert.equal(lab('Codex (gpt-6.2-sol/high)', 2, null), 'Codex (gpt-6.3-astra/high)');
  assert.equal(lab('Codex (gpt-6.2-astra/max)', 1, null), null);
  assert.equal(lab('Codex (gpt-6.2-sol/ultra)', 1, null), null); // ultra is never a rung
  assert.equal(lab('Codex (gpt-6.2-sol/ultra)', 1, agCaps()), null); // ultra is never a rung, even when the host lists it
  assert.equal(lab('Codex (gpt-6.2-sol/high)', 1, agCaps()), 'Codex (gpt-6.2-astra/medium)');
  // Astra starts at its first listed effort from medium up; none listed from medium up = Fallback
  const withAstra = (values: string[]): Caps => {
    const c = agCaps();
    c.providers.find(p => p.driverKind === 'codex')!.models.find(m => m.id === 'gpt-6.2-astra')!.options = [{ id: 'reasoningEffort', values }];
    return c;
  };
  assert.equal(lab('Codex (gpt-6.2-sol/high)', 1, withAstra(['high', 'max'])), 'Codex (gpt-6.2-astra/high)');
  assert.equal(lab('Codex (gpt-6.2-sol/high)', 1, withAstra(['low'])), null);
  // Older models use the task fallback at high.
  assert.equal(lab('Codex (gpt-6.1-sol/high)', 1, agCaps()), null);
  assert.equal(lab('Codex (gpt-6.1-sol/high)', 2, agCaps()), null);
  assert.equal(lab('Codex (gpt-6.2-sol)', 1, agCaps()), null);
});

test('S4: an Antigravity claude-* model is the Claude family, a gemini-* model the Gemini family', async () => {
  const { familyOf } = await import('../tools/agents/skills/autonomous-engineering/scripts/dispatch.ts');
  assert.equal(familyOf(parseModelRef('Antigravity (claude-opus-5-5/high)')), 'Claude');
  assert.equal(familyOf(parseModelRef('Antigravity (gemini-4-neon/medium)')), 'Gemini');
});

test('pool routing forms: Codex CLI is a lead handoff; a named Cursor model carries its effort', () => {
  const cli = parseModelRef('Codex CLI (gpt-6.1-sol/medium)');
  assert.equal(cli.agent, 'Codex'); assert.equal(cli.cli, true); assert.equal(cli.modelId, 'gpt-6.1-sol'); assert.equal(cli.effort, 'medium');
  assert.equal(cli.label, 'Codex CLI (gpt-6.1-sol/medium)');
  const h = res('Codex CLI (gpt-6.1-sol/medium)'); assert.equal(h.dispatch, 'handoff'); assert.match(h.reason, /codex exec/);
  assert.throws(() => parseModelRef('Codex CLI (auto)'), /named model/);
  assert.equal(parseModelRef('Codex (gpt-6.1-sol/medium)').cli, undefined);
  const neon = parseModelRef('Cursor (gemini-4-neon/low)');
  assert.equal(neon.modelId, 'gemini-4-neon'); assert.equal(neon.effort, 'low');
  const withNeon = caps(); withNeon.providers.find((p) => p.providerInstanceId === 'cursor')!.models.push({ id: 'gemini-4-neon', options: [{ id: 'reasoning_effort', values: ['low', 'medium', 'high', 'xhigh'] }] });
  const r = resolveTarget(neon, { caps: withNeon, host: 't3' }) as Target;
  assert.equal(r.dispatch, 't3-delegate'); assert.equal(r.model, 'gemini-4-neon'); assert.deepEqual(r.options, [{ id: 'reasoning_effort', value: 'low' }]);
  assert.equal(parseModelRef('Cursor (auto)').mode, 'auto');
  const up = escalate(parseModelRef('Codex CLI (gpt-6.1-sol/low)'), 1);
  assert.ok(up); assert.equal(up!.cli, true); assert.match(up!.label, /^Codex CLI \(gpt-6\.1-sol\//);
});

test('high ceiling applies to initial targets, retries and handoffs even when the provider supports more', () => {
  for (const model of ['Claude (opus/max)', 'Codex CLI (gpt-6.3-astra/xhigh)', 'Grok Build (gemini-4-neon/max)', 'Antigravity (gemini-4-neon/xhigh)']) {
    for (const opts of [{ host: 't3', caps: agCaps() }, { host: 'claude-code' }]) {
      assert.ok(isUnavailable(resolveTarget(parseModelRef(model), opts)));
    }
  }
  assert.throws(() => chooseTarget({ model: 'Claude (opus/max)' }, 0, t3), /ceiling/);
  const unsafe = caps();
  unsafe.providers[1].models[0].options = eff(['high', 'max'], 'max');
  assert.ok(isUnavailable(resolveTarget(parseModelRef('Claude (opus/low)'), { host: 't3', caps: unsafe })));
  const sol = 'Codex CLI (gpt-6.2-sol/high)';
  const next = chooseTarget({ model: sol, fallback: 'Claude (opus/medium)' }, 1, { host: 'other' });
  assert.equal(next.target.label, 'Codex CLI (gpt-6.3-astra/medium)');
  const neon = chooseTarget({ model: 'Antigravity (gemini-4-neon/high)', fallback: 'Claude (opus/medium)' }, 1, { host: 't3', caps: agCaps() });
  assert.equal(neon.used, 'fallback');
});

test('explicit Codex CLI assignments keep their handoff even with a runnable fallback', () => {
  const model = 'Codex CLI (gpt-6.3-astra/medium)';
  const slice = { model, fallback: 'Claude (sonnet/medium)' };
  for (const failures of [0, 1]) {
    const pick = chooseTarget(slice, failures, t3);
    assert.equal(pick.used, 'handoff');
    assert.equal(pick.target.label, failures ? model.replace('medium', 'high') : model);
    assert.deepEqual(pick.chain.map(step => step.result), ['ok']);
  }
  assert.equal(chooseTarget(slice, 2, t3).used, 'fallback');
});

test('Codex CLI escalation ignores missing or older T3 model listings', () => {
  const slice = { model: 'Codex CLI (gpt-6.2-sol/medium)', fallback: 'Claude (sonnet/medium)' };
  for (const catalog of [caps(), agCaps()]) {
    const opts = { host: 't3', caps: catalog };
    assert.equal(chooseTarget(slice, 1, opts).target.label, 'Codex CLI (gpt-6.2-sol/high)');
    const next = chooseTarget(slice, 2, opts);
    assert.equal(next.used, 'handoff');
    assert.equal(next.target.label, 'Codex CLI (gpt-6.3-astra/medium)');
  }
});

test('a model that offers only efforts above high is never delegated, with or without a known default', () => {
  const only = (options: object[]) => ({ host: 't3', caps: { providers: [{ providerInstanceId: 'antigravity', driverKind: 'antigravity', models: [{ id: 'gemini-x', options }] }] } as Caps });
  const run = (text: string, options: object[]) => resolveTarget(parseModelRef(text), only(options));
  const above = [{ id: 'thought_level', values: ['xhigh', 'max'] }];
  for (const text of ['Antigravity (gemini-x/high)', 'Antigravity (gemini-x)']) assert.ok(isUnavailable(run(text, above)), text);
  assert.ok(!isUnavailable(run('Antigravity (gemini-x/high)', [{ id: 'thought_level', values: ['high', 'xhigh'] }])));
  assert.ok(!isUnavailable(run('Antigravity (gemini-x)', [])), 'a model with no effort setting still runs');
});

test('a named model on Grok Build ranks as that model does on its own subscription', () => {
  const rank = (text: string) => rankOf(parseModelRef(text), DEFAULT_POLICY);
  assert.equal(rank('Grok Build (gpt-6.3-astra/medium)'), rank('Codex CLI (gpt-6.3-astra/medium)'));
  assert.equal(rank('Grok Build (gemini-4-neon/high)'), rank('Antigravity (gemini-4-neon/high)'));
  assert.equal(rank('Grok Build (claude-opus-5-6/high)'), rank('Claude (opus/high)'));
  assert.equal(rank('Grok Build (Auto)'), DEFAULT_POLICY.ranks.Cursor);
  assert.equal(rank('Grok Build (grok-4.7/high)'), DEFAULT_POLICY.ranks.Cursor);
});

test('Codex ranks follow the documented tier of each model and effort', () => {
  const rank = (text: string) => rankOf(parseModelRef(text), DEFAULT_POLICY);
  for (const [model, low, medium, high] of [['gpt-6.3-astra', 2, 3, 3], ['gpt-6.2-sol', 2, 3, 3], ['gpt-6.2-astra', 2, 3, 3], ['gpt-6.1-sol', 2, 2, 3]] as const)
    assert.deepEqual(['low', 'medium', 'high'].map(e => rank(`Codex CLI (${model}/${e})`)), [low, medium, high], model);
  assert.equal(rank('Grok Build (gpt-6.3-astra/low)'), 2);
  assert.equal(rank('Codex (auto)'), 3);
});

test('default ranks agree with every documented tier row at low, medium and high', () => {
  const md = readFileSync(new URL('../tools/agents/skills/multi-agent-planning/references/model-tiers.md', import.meta.url), 'utf8');
  const want: Record<string, number> = { 'not routable': 0, cheap: 1, 'cheap only': 1, mid: 2, strong: 3 }, latest = new Map<string, [number, string]>();
  for (const line of md.split('\n')) {
    const [, agent, id, effort, , tier] = line.split('|').map(x => x.trim());
    if (!['Claude', 'Codex', 'Antigravity'].includes(agent) || !(tier in want)) continue;
    const model = id.split(' ')[0], name = agent === 'Claude' ? /(haiku|sonnet|opus|fable)/.exec(model)![1] : model;
    for (const e of effort === 'any' ? ['low', 'medium', 'high'] : [effort]) {
      const label = `${agent === 'Codex' ? 'Codex CLI' : agent} (${name}/${e})`;
      // a Claude tier names its newest model, which the table lists first
      if (['low', 'medium', 'high'].includes(e) && !latest.has(label)) latest.set(label, [want[tier], line]);
    }
  }
  assert.ok(latest.size > 30, `${latest.size} rows read`);
  for (const [label, [rank, line]] of latest) assert.equal(rankOf(parseModelRef(label), DEFAULT_POLICY), rank, `${label}: ${line}`);
  assert.equal(rankOf(parseModelRef('Antigravity (claude-sonnet-5-5/low)'), DEFAULT_POLICY), 1);
  assert.equal(rankOf(parseModelRef('Antigravity (claude-opus-5-5/low)'), DEFAULT_POLICY), 2);
});

test('a Codex CLI Fallback does not override a primary that is itself a manual handoff', () => {
  const none = { caps: null, host: 'other' };
  const r = chooseTarget({ model: 'Claude (opus/high)', fallback: 'Codex CLI (gpt-6.3-astra/high)' }, 0, none);
  assert.equal(r.target.label, 'Claude (opus/high)');
  assert.equal(r.used, 'handoff');
  assert.equal(chooseTarget({ model: 'Codex CLI (gpt-6.3-astra/high)', fallback: 'Claude (opus/high)' }, 0, none).target.label, 'Codex CLI (gpt-6.3-astra/high)');
});

test('a policy rank for a whole agent or Claude tier beats the narrower defaults; Antigravity keeps its model defaults', () => {
  const rank = (ranks: Record<string, number>, text: string) => rankOf(parseModelRef(text), parsePolicy({ ranks }));
  for (const e of ['low', 'medium', 'high']) assert.equal(rank({ Codex: 0 }, `Codex CLI (gpt-6.2-sol/${e})`), 0, e);
  assert.equal(rank({ Codex: 0, 'Codex gpt-6.2-sol/low': 2 }, 'Codex CLI (gpt-6.2-sol/low)'), 2, 'an explicit narrower rank still wins');
  assert.equal(rank({ Codex: 0 }, 'Grok Build (gpt-6.3-astra/low)'), 0);
  assert.equal(rank({ 'Claude sonnet': 3 }, 'Claude (sonnet/low)'), 3);
  assert.equal(rank({ 'Claude sonnet': 3 }, 'Claude (opus/low)'), 2);
  assert.equal(rank({ 'Codex gpt-6.1-terra': 3 }, 'Codex CLI (gpt-6.1-terra/low)'), 3);
  assert.equal(rank({ Antigravity: 1 }, 'Antigravity (gemini-4-neon/medium)'), 3, 'documented: its general rank is for unlisted models');
});
