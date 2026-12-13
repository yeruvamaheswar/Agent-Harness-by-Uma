// The routing table: one JSON file (references/routing-table.json) is the single source of truth.
// model-tiers.md shows it as a generated block; the planner, subagent-budget, and the engine read it from here.
// Usage: node --experimental-strip-types routing.ts check|render [--write]|assign SPEC|diff PROPOSED.json
import { readFileSync, writeFileSync } from 'node:fs';
import { DRIVER, familyOf, parseModelRef } from '../../autonomous-engineering/scripts/dispatch.ts';
import type { ModelRef } from '../../autonomous-engineering/scripts/dispatch.ts';

export type Size = 'cheap' | 'mid' | 'strong';
export type Row = { id: string; task: string; size: Size; primary: string; fallback: string; wave: string[]; escalate: string; basis: string };
export type Provider = { pool: string; status: 'routable' | 'review-only' | 'disabled'; driverKind: string; cli: string; route?: string; note?: string; models: Record<string, string[]> };
export type Table = {
  release: string; last_verified: string; stale_after_days: number; sources: string[];
  providers: Record<string, Provider>; rows: Row[];
  review: { rule: string; chains: Record<Size, string[]> };
  replacement_pool: string[]; pending_models: { provider: string; model: string; status: string; [k: string]: string }[];
};

export const TABLE_URL = new URL('../references/routing-table.json', import.meta.url);
export const TIERS_URL = new URL('../references/model-tiers.md', import.meta.url);
export const loadTable = (url: URL | string = TABLE_URL): Table => JSON.parse(readFileSync(url, 'utf8'));

// The provider key in the table for a parsed ref: Codex CLI is Codex, the cursor agent is Grok Build.
export function providerOf(ref: ModelRef): string | null {
  if (ref.agent === 'user' || ref.agent === 'CI') return null;
  return ref.agent === 'Cursor' ? 'Grok Build' : ref.agent;
}

// Every error for one routed model text: it parses, its provider is routable, the adapter matches dispatch.ts,
// and a named model and effort are listed for that provider.
export function refErrors(text: string, t: Table, { allowCI = false } = {}): string[] {
  let ref: ModelRef;
  try { ref = parseModelRef(text); } catch (e) { return [(e as Error).message]; }
  if (ref.agent === 'user') return [`${text}: a person is not a routed model`];
  if (ref.agent === 'CI') return allowCI ? [] : [`${text}: CI reviews only cheap slices`];
  const key = providerOf(ref)!, p = t.providers[key], errs: string[] = [];
  if (!p) return [`${text}: provider "${key}" is not in the table`];
  if (p.status !== 'routable') errs.push(`${text}: provider "${key}" is ${p.status}`);
  if (DRIVER[ref.agent] !== p.driverKind) errs.push(`${text}: adapter ${DRIVER[ref.agent]} does not match the table's driverKind ${p.driverKind}`);
  if (key === 'Codex' && !ref.cli) errs.push(`${text}: Codex runs only through the CLI route; write "Codex CLI (model/effort)"`);
  const model = ref.mode === 'tier' ? ref.tier : ref.mode === 'auto' ? 'auto' : ref.modelId;
  const efforts = model ? p.models[model] : undefined;
  if (!efforts) errs.push(`${text}: model "${model}" is not configured for ${key}`);
  else if (ref.effort && !efforts.includes(ref.effort)) errs.push(`${text}: effort "${ref.effort}" is not listed for ${model}`);
  else if (!ref.effort && ref.mode !== 'auto') errs.push(`${text}: name an effort`);
  return errs;
}

const providerText = (text: string) => { const r = parseModelRef(text); return providerOf(r); };
// The provider of a model text, or null when it does not parse: validation reports the parse error itself.
const safeProvider = (text: string) => { try { return providerText(text); } catch { return null; } };
const parses = (text: string) => { try { parseModelRef(text); return true; } catch { return false; } };

// Provider names as the user may type them for --down: the table key, the engine agent id, or the CLI route.
export function normalizeProvider(name: string, t: Table): string {
  const n = name.trim().toLowerCase();
  const alias: Record<string, string> = { cursor: 'Grok Build', 'grok build': 'Grok Build', 'codex cli': 'Codex', google: 'Antigravity', gemini: 'Antigravity', anthropic: 'Claude', openai: 'Codex' };
  const hit = Object.keys(t.providers).find(k => k.toLowerCase() === n) ?? alias[n];
  if (!hit) throw new Error(`unknown provider "${name}". Use one of: ${Object.keys(t.providers).join(', ')}`);
  return hit;
}

// The reviewer for a builder: first chain entry from another provider and, where both are known, another family.
export function reviewerFor(builder: string, size: Size, t: Table, down: string[] = []): string | null {
  const b = parseModelRef(builder), bp = providerOf(b), bf = familyOf(b);
  for (const c of t.review.chains[size]) {
    const r = parseModelRef(c);
    if (r.agent === 'CI') { if (size === 'cheap') return 'CI'; continue; } // CI never stands in for a model review of mid or strong work
    const rf = familyOf(r), rp = providerOf(r);
    if (!rp) continue; // a person is not a routed reviewer
    if (rp !== bp && !down.includes(rp) && !(bf && rf && bf === rf)) return c;
  }
  return null;
}

export function validateTable(t: Table): string[] {
  const errs: string[] = [];
  const ids = new Set<string>();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t.last_verified ?? '') || Number.isNaN(Date.parse(`${t.last_verified}T00:00:00Z`)) || new Date(`${t.last_verified}T00:00:00Z`).toISOString().slice(0, 10) !== t.last_verified)
    errs.push(`last_verified "${t.last_verified}" is not a real YYYY-MM-DD date`);
  if (!(Number.isFinite(t.stale_after_days) && t.stale_after_days > 0)) errs.push(`stale_after_days must be a positive number`);
  if (!t.sources?.length) errs.push('sources: list at least one dated source');
  for (const row of t.rows) {
    if (ids.has(row.id)) errs.push(`row ${row.id}: duplicate id`);
    ids.add(row.id);
    errs.push(...refErrors(row.primary, t).map(e => `row ${row.id} primary: ${e}`));
    if (!['cheap', 'mid', 'strong'].includes(row.size)) errs.push(`row ${row.id}: size "${row.size}" must be cheap, mid, or strong`);
    if (row.fallback !== 'none') {
      errs.push(...refErrors(row.fallback, t).map(e => `row ${row.id} fallback: ${e}`));
      if (parses(row.fallback) && parses(row.primary) && providerText(row.fallback) === providerText(row.primary)) errs.push(`row ${row.id}: the fallback shares the primary's provider (a quota stop would strand it)`);
    }
    for (const w of row.wave) errs.push(...refErrors(w, t).map(e => `row ${row.id} wave: ${e}`));
    if (row.wave.length && row.wave[0] !== row.primary) errs.push(`row ${row.id}: the wave must start with the primary`);
    if (row.size !== 'cheap' && t.review.chains[row.size])
      for (const b of new Set([row.primary, ...row.wave, ...(row.fallback === 'none' ? [] : [row.fallback])]))
        if (parses(b) && !reviewerFor(b, row.size, t)) errs.push(`row ${row.id}: no reviewer from another provider for ${b}`);
  }
  for (const [size, chain] of Object.entries(t.review.chains)) for (const c of chain) errs.push(...refErrors(c, t, { allowCI: size === 'cheap' }).map(e => `review ${size}: ${e}`));
  // no monopoly: no provider leads half the rows, and every routable provider has work somewhere
  const shares = primaryShares(t);
  for (const [p, n] of Object.entries(shares)) if (n / t.rows.length >= 0.5) errs.push(`monopoly: ${p} is the primary in ${n} of ${t.rows.length} rows (must be under half)`);
  for (const [p, v] of Object.entries(t.providers)) if (v.status === 'routable' && !t.rows.some(r => safeProvider(r.primary) === p || (r.fallback !== 'none' && safeProvider(r.fallback) === p)))
    errs.push(`routable provider ${p} is neither a primary nor a fallback in any row`);
  for (const x of t.replacement_pool) errs.push(...refErrors(x, t).map(e => `replacement_pool: ${e}`));
  return errs;
}

// Primary rows per provider.
export function primaryShares(t: Table): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of t.rows) { const p = safeProvider(r.primary); if (p) out[p] = (out[p] ?? 0) + 1; }
  return out;
}

export function staleness(t: Table, today: Date = new Date()) {
  const days = Math.floor((today.getTime() - Date.parse(`${t.last_verified}T00:00:00Z`)) / 86_400_000);
  return { days, stale: Number.isNaN(days) || !(days <= t.stale_after_days), last_verified: t.last_verified, stale_after_days: t.stale_after_days };
}

// Spread one wave across providers. For each slice, take the wave of its row, skip unavailable providers, and pick
// the provider with the fewest slices so far (ties keep the row's order). With none left, the row's Fallback.
export function assignWave(slices: { id: string; task: string }[], t: Table, unavailable: string[] = []) {
  const down = unavailable.map(u => normalizeProvider(u, t)), load: Record<string, number> = {};
  return slices.map(s => {
    const row = t.rows.find(r => r.id === s.task);
    if (!row) throw new Error(`slice ${s.id}: no routing row "${s.task}". Rows: ${t.rows.map(r => r.id).join(', ')}`);
    const reviewer = (m: string) => (row.size === 'cheap' ? 'CI' : reviewerFor(m, row.size, t, down));
    // candidates: the row's wave (or primary), then its Fallback; each needs an available provider and, above cheap, an available reviewer
    const pool = [...(row.wave.length ? row.wave : [row.primary])];
    const options = pool.filter(w => !down.includes(providerText(w)!) && reviewer(w));
    // strong work stays on the row's first available wave entry (heavy work is Claude, user 2026-12-13); other sizes spread by load
    const spread = row.size !== 'strong';
    let pick = options.map((w, i) => ({ w, i, l: load[providerText(w)!] ?? 0 })).sort((a, b) => (spread ? a.l - b.l : 0) || a.i - b.i)[0]?.w;
    let fromFallback = false;
    if (!pick && row.fallback !== 'none' && !down.includes(providerText(row.fallback)!) && reviewer(row.fallback)) { pick = row.fallback; fromFallback = true; }
    if (!pick) return { slice: s.id, task: row.id, model: null, reviewer: null, reason: 'BLOCKED: no available builder with an available reviewer from another provider' };
    const p = providerText(pick)!;
    load[p] = (load[p] ?? 0) + 1;
    return { slice: s.id, task: row.id, model: pick, reviewer: reviewer(pick), reason: fromFallback ? `no wave entry available: the row's Fallback (${p})` : spread ? `least-loaded available provider (${p})` : `strong work stays on the first available wave entry (${p})` };
  });
}

export function render(t: Table): string {
  const cell = (s: string) => (s.startsWith('none') || s === 'CI' ? s : `\`${s}\``);
  const lines = [
    `Generated from \`routing-table.json\` (release ${t.release}, last verified ${t.last_verified}, stale after ${t.stale_after_days} days). Do not edit this block; edit the JSON and run \`routing.ts render --write\`.`,
    '',
    '| Task | Size | Primary | Fallback (other provider) | Parallel wave | Reviewer of the primary | Escalate when | Basis |',
    '|---|---|---|---|---|---|---|---|',
    ...t.rows.map(r => `| ${r.task} | ${r.size} | ${cell(r.primary)} | ${cell(r.fallback)} | ${r.wave.length ? r.wave.map(cell).join(', ') : 'none'} | ${r.size === 'cheap' ? 'CI' : cell(reviewerFor(r.primary, r.size, t) ?? 'none')} | ${r.escalate} | ${r.basis} |`),
    '',
    `Review rule: ${t.review.rule} Chains: ${(Object.keys(t.review.chains) as Size[]).map(k => `${k}: ${t.review.chains[k].map(cell).join(' > ')}`).join('; ')}.`,
  ];
  return lines.join('\n');
}

export const START = '<!-- routing-table:start -->', END = '<!-- routing-table:end -->';
export function spliceTiers(md: string, block: string): string {
  const a = md.indexOf(START), b = md.indexOf(END);
  if (a < 0 || b < a) throw new Error(`model-tiers.md needs ${START} and ${END}`);
  return `${md.slice(0, a + START.length)}\n${block}\n${md.slice(b)}`;
}

// Row-level diff of a proposed table against the current one, for the refresh approval step.
export function diffTables(cur: Table, next: Table): string[] {
  const out: string[] = [];
  const keys = ['task', 'size', 'primary', 'fallback', 'wave', 'escalate'] as const;
  for (const r of next.rows) {
    const o = cur.rows.find(x => x.id === r.id);
    if (!o) { out.push(`+ ${r.id}: ${r.primary} (new row; ${r.basis})`); continue; }
    for (const k of keys) if (JSON.stringify(o[k]) !== JSON.stringify(r[k])) out.push(`~ ${r.id}.${k}: ${JSON.stringify(o[k])} -> ${JSON.stringify(r[k])} (${r.basis})`);
  }
  for (const o of cur.rows) if (!next.rows.some(r => r.id === o.id)) out.push(`- ${o.id}: removed`);
  if (JSON.stringify(cur.review) !== JSON.stringify(next.review)) out.push('~ review chains changed');
  if (JSON.stringify(cur.replacement_pool) !== JSON.stringify(next.replacement_pool)) out.push(`~ replacement_pool: ${JSON.stringify(next.replacement_pool)}`);
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2), cmd = argv[0], t = loadTable();
  const usage = (msg?: string): never => {
    if (msg) console.error(msg);
    console.error('usage: routing.ts check | render [--write] | assign "1:scoped-code,2:ui" [--down Codex,Claude] | diff PROPOSED.json');
    process.exit(2);
  };
  const flag = (name: string) => { const i = argv.indexOf(name); if (i < 0) return undefined; const v = argv[i + 1]; if (!v || v.startsWith('--')) usage(`${name} needs a value`); return v; };
  const positional = argv.slice(1).filter((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--down');
  if (cmd === 'check') {
    let errs = validateTable(t);
    const st = staleness(t);
    let tiersFresh = false;
    try { tiersFresh = readFileSync(TIERS_URL, 'utf8') === spliceTiers(readFileSync(TIERS_URL, 'utf8'), render(t)); } catch (e) { errs = [...errs, `render: ${(e as Error).message}`]; }
    console.log(JSON.stringify({ ok: !errs.length && tiersFresh, stale: st.stale, days_since_verified: st.days, stale_after_days: st.stale_after_days,
      next: st.stale ? 'STALE: run the refresh-models skill before you route' : 'fresh', model_tiers_block: tiersFresh ? 'fresh' : 'out of date: run routing.ts render --write',
      shares: primaryShares(t), pending_models: t.pending_models.map(m => `${m.provider} ${m.model}: ${m.status}`), errors: errs }, null, 2));
    process.exit(errs.length || !tiersFresh ? 1 : 0);
  } else if (cmd === 'render') {
    const errs = validateTable(t);
    if (errs.length) usage(`the table is invalid; fix it first:\n${errs.join('\n')}`);
    if (argv.includes('--write')) writeFileSync(TIERS_URL, spliceTiers(readFileSync(TIERS_URL, 'utf8'), render(t)));
    else console.log(render(t));
  } else if (cmd === 'assign') {
    const spec = positional[0];
    if (!spec) usage('assign needs a slice list such as "1:scoped-code,2:ui"');
    const down = (flag('--down') ?? '').split(',').map(x => x.trim()).filter(Boolean);
    const slices = spec.split(',').filter(Boolean).map(x => { const [id, task] = x.split(':'); if (!id || !task) usage(`bad slice "${x}": write id:row`); return { id, task }; });
    console.log(JSON.stringify(assignWave(slices, t, down), null, 2));
  } else if (cmd === 'diff') {
    if (!positional[0]) usage('diff needs the proposed table file');
    console.log(diffTables(t, loadTable(positional[0])).join('\n') || 'no routing change');
  } else usage();
}
