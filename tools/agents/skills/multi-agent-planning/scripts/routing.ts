// The routing table: one JSON file (references/routing-table.json) is the single source of truth.
// model-tiers.md shows it as a generated block; the planner, subagent-budget, and the engine read it from here.
// Usage: node --experimental-strip-types routing.ts check|render [--write]|assign SPEC [--usage FILE] [--telemetry FILE[,FILE]|none]|diff PROPOSED.json|pstack [--write] [--rule FILE]|balance [--log FILE] [--plan SPEC] [--today ISO]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { DRIVER, EFFORTS as LADDER, familyOf, parseModelRef } from '../../autonomous-engineering/scripts/dispatch.ts';
import { DEFAULT_POLICY, rankOf } from '../../autonomous-engineering/scripts/usage.ts';
import type { ModelRef } from '../../autonomous-engineering/scripts/dispatch.ts';
import { parseSnapshot } from '../../autonomous-engineering/scripts/usage.ts';
import { readTelemetryFiles } from '../../autonomous-engineering/scripts/telemetry.ts';
import type { TelemetryRow } from '../../autonomous-engineering/scripts/telemetry.ts';

export type Size = 'cheap' | 'mid' | 'strong';
export type Row = { id: string; task: string; size: Size; primary: string; fallback: string; wave: string[]; escalate: string; basis: string; locked_by?: string };
export type Budget = { prefer_under: number; steps: { at: number; down: number }[] };
export type Provider = { pool: string; status: 'routable' | 'review-only' | 'disabled'; driverKind: string; cli: string; route?: string; note?: string; models: Record<string, string[]> };
export type PoolBalance = { target: number; under?: { share_below?: number; week_below?: number; from_day?: number }; over?: { week_at?: number; five_hour_caps?: number } };
export type Balance = { locked_by?: string; pools: Record<string, PoolBalance>; note?: string };
export type Panel = { rows: string[]; skip_at: number; locked_by?: string; note?: string };
export type RiskPanel = { builders: [string, string]; judge: string };
// escalate: set when no builder qualifies. The Fallback ladder is spent: pause the slice and ask the user, never a dead end.
export type WaveAssignment = { slice: string; task: string; model: string | null; reviewer: string | null; panel?: RiskPanel; reason: string; escalate?: 'user' };
export type BalanceLogEntry = {
  at?: string; pool: string; sub_pool?: string | null; window: '5h' | 'week' | 'week-fable' | string;
  used_pct: number | null; reached?: boolean; resets_at?: string | null; week_day?: number | null;
  status: 'read' | 'unknown' | string; source?: string; observed_at?: string | null; note?: string | null;
};
export type PoolBalanceRow = {
  pool: string; target: number; share: number; week_used: number | null; week_day: number | null;
  observed_at: string | null; five_hour_caps: number; status: 'OK' | 'UNDER' | 'OVER' | 'UNDER+OVER';
  under: string[]; over: string[];
};
export type BalanceReport = { share_source: 'plan' | 'primaries'; rows: PoolBalanceRow[]; proposed: string[] };
export type Table = {
  release: string; last_verified: string; stale_after_days: number; sources: string[];
  providers: Record<string, Provider>; rows: Row[];
  review: { rule: string; chains: Record<Size, string[]>; locked_by?: string };
  budget?: Budget;
  balance?: Balance;
  panel?: Panel;
  replacement_pool: string[]; pending_models: { provider: string; model: string; status: string; [k: string]: string }[];
  pstack?: { rule: string; rule_note?: string; slots: { at: string; role: string }[] };
};

export const TABLE_URL = new URL('../references/routing-table.json', import.meta.url);
export const TIERS_URL = new URL('../references/model-tiers.md', import.meta.url);
export const FACTS_URL = new URL('../references/routing.md', import.meta.url);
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
  if (ref.effort && !LADDER.includes(ref.effort)) errs.push(`${text}: high is the effort ceiling`);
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
  const native = [
    ...t.rows.flatMap(r => nativeFirstErrors([...(r.wave.length ? r.wave : [r.primary]), ...(r.fallback === 'none' ? [] : [r.fallback])], `row ${r.id}`, t)),
    ...(Object.keys(t.review.chains) as Size[]).flatMap(k => nativeFirstErrors(t.review.chains[k], `review chain ${k}`, t)),
  ];
  return [...errs, ...pstackSlotErrors(t), ...native, ...lockErrors(t), ...balanceErrors(t), ...panelErrors(t)];
}

// Primary rows per provider.
// Native first (user 2026-12-13): a model with its own subscription runs there before the same model on Grok Build.
const NATIVE: [RegExp, string][] = [[/^gpt-/, 'Codex'], [/^gemini-/, 'Antigravity'], [/^claude-/, 'Claude']];
function nativeOf(text: string, t: Table): string | null {
  try {
    const r = parseModelRef(text);
    if (providerOf(r) !== 'Grok Build' || r.mode !== 'model' || !r.modelId) return null;
    const hit = NATIVE.find(([re]) => re.test(r.modelId!));
    return hit && t.providers[hit[1]]?.status === 'routable' && t.providers[hit[1]].models[r.modelId] ? hit[1] : null;
  } catch { return null; }
}
const modelIdOf = (text: string) => { try { return parseModelRef(text).modelId; } catch { return undefined; } };
// Errors for one ordered candidate list: each Grok Build duplicate needs the native entry of the same model earlier.
export function nativeFirstErrors(list: string[], where: string, t: Table): string[] {
  return list.flatMap((x, i) => {
    const nat = nativeOf(x, t);
    if (!nat) return [];
    const id = modelIdOf(x);
    const earlier = list.slice(0, i).some(y => safeProvider(y) === nat && modelIdOf(y) === id);
    return earlier ? [] : [`${where}: ${x} comes before ${nat} runs ${id} (native subscription first)`];
  });
}

export function lockErrors(t: Table): string[] {
  const bad = (v: unknown) => v !== undefined && (typeof v !== 'string' || !v.trim());
  const b = t.budget, pctOk = (n: unknown) => typeof n === 'number' && n > 0 && n <= 100;
  const budget = !b ? [] : [
    ...(pctOk(b.prefer_under) ? [] : [`budget.prefer_under must be a percent from 1 to 100`]),
    ...(Array.isArray(b.steps) && b.steps.every(x => pctOk(x.at) && Number.isInteger(x.down) && x.down > 0) ? [] : ['budget.steps: each step needs "at" (1 to 100) and "down" (a positive whole number)']),
  ];
  return [
    ...budget,
    ...t.rows.filter(r => bad(r.locked_by)).map(r => `row ${r.id}: locked_by must name who locked it and when`),
    ...(bad(t.review.locked_by) ? ['review: locked_by must name who locked it and when'] : []),
    ...(bad(t.balance?.locked_by) ? ['balance: locked_by must name who locked it and when'] : []),
    ...(bad(t.panel?.locked_by) ? ['panel: locked_by must name who locked it and when'] : []),
  ];
}

export function panelErrors(t: Table): string[] {
  if (!t.panel) return [];
  const errs: string[] = [];
  if (typeof t.panel.skip_at !== 'number' || !Number.isFinite(t.panel.skip_at) || t.panel.skip_at < 1 || t.panel.skip_at > 100)
    errs.push('panel.skip_at must be a percent from 1 to 100');
  if (!Array.isArray(t.panel.rows) || !t.panel.rows.length)
    errs.push('panel.rows: list at least one row');
  else
    for (const id of t.panel.rows)
      if (!t.rows.some(r => r.id === id)) errs.push(`panel.rows: unknown row "${id}"`);
  return errs;
}

export function balanceErrors(t: Table): string[] {
  if (!t.balance) return [];
  const errs: string[] = [];
  const pools = t.balance.pools;
  if (!pools || typeof pools !== 'object' || !Object.keys(pools).length) return ['balance.pools: list at least one pool'];
  let sum = 0;
  for (const [k, cfg] of Object.entries(pools)) {
    if (!t.providers[k]) errs.push(`balance.pools.${k}: provider "${k}" is not in the table`);
    if (typeof cfg?.target !== 'number' || !Number.isFinite(cfg.target) || cfg.target < 0) errs.push(`balance.pools.${k}: target must be a non-negative number`);
    else sum += cfg.target;
  }
  if (sum !== 100) errs.push(`balance.pools: targets sum to ${sum}, must sum to 100`);
  return errs;
}

export function pstackSlotErrors(t: Table): string[] {
  return (t.pstack?.slots ?? []).flatMap(s => {
    const r = slotGet(t, s.at);
    if (!r) return [`pstack slot ${s.at}: no such model entry`];
    return safeProvider(r.get() as string) === 'Grok Build' ? [] : [`pstack slot ${s.at}: holds ${r.get()}, not a Grok Build model`];
  });
}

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
// X1, pool budget (pstack's budget knob, driven by each pool's used quota). `usage` maps a provider to its highest
// used % (quota or rate). A pool at 100% is down. Cheap and mid slices prefer pools under `prefer_under`, and a pool at
// or above a step runs that many effort steps lower (never below low). Strong slices keep their effort: heavy work
// is not cheapened; the reason names the busy pool instead.
export function poolUsage(raw: unknown, t: Table): Record<string, number> {
  const snap = parseSnapshot(raw), out: Record<string, number> = {};
  for (const [agent, u] of Object.entries(snap.agents)) {
    let key: string;
    try { key = normalizeProvider(agent, t); } catch { continue; }
    const pcts = (u.limits ?? []).filter(l => l.kind !== 'context').map(l => (l.reached ? 100 : typeof l.usedPct === 'number' ? l.usedPct : NaN)).filter(n => !Number.isNaN(n));
    if (pcts.length) out[key] = Math.max(out[key] ?? 0, ...pcts);
  }
  return out;
}

// Pool usage from run telemetry (ae writes plans/<slug>.telemetry.jsonl): the newest reading per pool wins, because
// usage falls after a reset. A reading counts until its resetAt, or for TELEMETRY_FRESH_MS when it has none. The window
// is rolling, so the log can grow without pinning a pool: a resetAt counts for at most TELEMETRY_MAX_MS (the longest
// real window, a week), and a reading dated in the future (clock skew, a bad row) is skipped, since it would win forever.
export const TELEMETRY_FRESH_MS = 5 * 3600_000;
export const TELEMETRY_MAX_MS = 7 * 24 * 3600_000;
export const TELEMETRY_SKEW_MS = 5 * 60_000;
export function telemetryUsage(rows: TelemetryRow[], t: Table, now = new Date()): Record<string, number> {
  const latest: Record<string, { at: number; pct: number }> = {};
  const byDriver = Object.fromEntries(Object.entries(DRIVER).map(([agent, driver]) => [driver.toLowerCase(), agent]));
  for (const r of rows) {
    if (!r.pools) continue;
    // a time that does not parse makes the reading invalid: skipped, never fresh forever
    const at = Date.parse(r.at), reset = r.resetAt === undefined ? undefined : Date.parse(r.resetAt);
    if (Number.isNaN(at) || Number.isNaN(reset) || at > now.getTime() + TELEMETRY_SKEW_MS) continue;
    const until = reset !== undefined ? Math.min(reset, at + TELEMETRY_MAX_MS) : at + TELEMETRY_FRESH_MS;
    if (until <= now.getTime()) continue;
    for (const [name, pct] of Object.entries(r.pools)) {
      if (typeof pct !== 'number' || !Number.isFinite(pct) || pct < 0 || pct > 100) continue;
      let key: string;
      try { key = normalizeProvider(byDriver[name.toLowerCase()] ?? name, t); } catch { continue; }
      if (!latest[key] || latest[key].at <= at) latest[key] = { at, pct };
    }
  }
  return Object.fromEntries(Object.entries(latest).map(([k, v]) => [k, v.pct]));
}
// Two readings of one pool (a snapshot and telemetry): the busier one wins, so the budget never under-counts.
export const mergeUsage = (...maps: Record<string, number>[]) =>
  maps.reduce<Record<string, number>>((out, m) => { for (const [k, v] of Object.entries(m)) out[k] = Math.max(out[k] ?? 0, v); return out; }, {});

export function lowerEffort(text: string, steps: number, t: Table, size: Size = 'cheap'): string {
  if (steps <= 0) return text;
  const r = parseModelRef(text);
  if (!r.effort || r.mode === 'auto') return text;
  const key = providerOf(r)!, model = r.mode === 'tier' ? r.tier! : r.modelId!, listed = t.providers[key]?.models[model] ?? [];
  // Sonnet low is cheap. A busy pool cannot lower a mid task below its tier.
  const floor = size === 'mid' && r.tier === 'sonnet' ? LADDER.indexOf('medium') : 0;
  const below = LADDER.slice(floor, LADDER.indexOf(r.effort)).filter(e => listed.includes(e)).reverse();
  const e = below[Math.min(steps, below.length) - 1];
  return !e ? text : text.replace(new RegExp(`/${r.effort}(?=[,)])`), `/${e}`);
}

export function budgetSteps(pct: number | undefined, t: Table): number {
  if (pct === undefined) return 0;
  return Math.max(0, ...(t.budget?.steps ?? []).filter(s => pct >= s.at).map(s => s.down));
}

export function assignWave(slices: { id: string; task: string }[], t: Table, unavailable: string[] = [], usage: Record<string, number> = {}): WaveAssignment[] {
  const full = Object.entries(usage).filter(([, v]) => v >= 100).map(([k]) => k);
  const down = [...unavailable.map(u => normalizeProvider(u, t)), ...full], load: Record<string, number> = {};
  const preferUnder = t.budget?.prefer_under ?? 101;
  return slices.map(s => {
    const row = t.rows.find(r => r.id === s.task);
    if (!row) throw new Error(`slice ${s.id}: no routing row "${s.task}". Rows: ${t.rows.map(r => r.id).join(', ')}`);
    const reviewer = (m: string) => (row.size === 'cheap' ? 'CI' : reviewerFor(m, row.size, t, down));
    // candidates: the row's wave (or primary), then its Fallback; each needs an available provider and, above cheap, an available reviewer
    const pool = [...(row.wave.length ? row.wave : [row.primary])];
    const avail = pool.filter(w => !down.includes(providerText(w)!) && reviewer(w));
    // native first also at pick time: a Grok Build copy waits while its native entry for the same model is available
    const options = avail.filter(w => { const nat = nativeOf(w, t); return !nat || !avail.some(y => safeProvider(y) === nat && modelIdOf(y) === modelIdOf(w)); });
    // strong work stays on the row's first available wave entry; other sizes
    // prefer pools under the budget line, then spread by load
    const spread = row.size !== 'strong';
    const busy = (w: string) => ((usage[providerText(w)!] ?? 0) >= preferUnder ? 1 : 0);
    let pick = options.map((w, i) => ({ w, i, b: busy(w), l: load[providerText(w)!] ?? 0 })).sort((a, b) => (spread ? a.b - b.b || a.l - b.l : 0) || a.i - b.i)[0]?.w;
    let fromFallback = false;
    if (!pick && row.fallback !== 'none' && !down.includes(providerText(row.fallback)!) && reviewer(row.fallback)) { pick = row.fallback; fromFallback = true; }
    if (!pick) return { slice: s.id, task: row.id, model: null, reviewer: null, reason: 'BLOCKED: no available builder with an available reviewer from another provider; the Fallback ladder is spent: pause and escalate to the user', escalate: 'user' };
    const p = providerText(pick)!, pct = usage[p];
    load[p] = (load[p] ?? 0) + 1;
    let reason = fromFallback ? `no wave entry available: the row's Fallback (${p})` : spread ? `least-loaded available provider (${p})` : `strong work stays on the first available wave entry (${p})`;
    const steps = spread ? budgetSteps(pct, t) : 0, model = lowerEffort(pick, steps, t, row.size);
    if (model !== pick) reason += `; ${p} pool ${pct}% used: effort lowered ${steps} step(s)`;
    else if (pct !== undefined && budgetSteps(pct, t) > 0) reason += `; ${p} pool ${pct}% used${spread ? '' : ' (strong work keeps its effort)'}`;
    let panel: RiskPanel | undefined;
    if (t.panel?.rows.includes(row.id)) {
      const skipAt = t.panel.skip_at;
      const poolBusy = (prov: string) => usage[prov] !== undefined && usage[prov] >= skipAt;
      const builderA = model, provA = providerText(builderA)!, famA = familyOf(parseModelRef(builderA));
      let skipWhy: string | null = null;
      if (poolBusy(provA)) {
        skipWhy = `${provA} pool ${usage[provA]}% used (>= ${skipAt}%)`;
      } else if (row.fallback === 'none') {
        skipWhy = 'no fallback builder configured';
      } else {
        const builderB = row.fallback, provB = providerText(builderB)!;
        if (provB === provA) {
          skipWhy = `fallback ${provB} shares builder A's provider`;
        } else if (down.includes(provB)) {
          skipWhy = usage[provB] !== undefined && usage[provB] >= 100
            ? `${provB} pool ${usage[provB]}% used (>= ${skipAt}%)`
            : `${provB} is down`;
        } else if (poolBusy(provB)) {
          skipWhy = `${provB} pool ${usage[provB]}% used (>= ${skipAt}%)`;
        } else if (famA && familyOf(parseModelRef(builderB)) === famA) {
          // two builders of one model family (say Astra on Codex and on Grok Build) are not two opinions
          skipWhy = `fallback ${builderB} is the same model family as builder A`;
        } else {
          const famB = familyOf(parseModelRef(builderB));
          const judgePool = (t.review.chains.strong ?? []).filter(c => {
            const r = parseModelRef(c);
            if (r.agent === 'CI') return false;
            const rp = providerOf(r), rf = familyOf(r);
            if (!rp || rp === provA || rp === provB) return false;
            // a judge needs a known family that differs from both builders' (Auto has none, so it never judges)
            if (!rf || (famA && famA === rf) || (famB && famB === rf)) return false;
            return true;
          });
          const judge = judgePool.find(c => {
            const rp = providerText(c)!;
            return !down.includes(rp) && !poolBusy(rp);
          });
          if (!judge) {
            const detail = judgePool.map(c => {
              const rp = providerText(c)!;
              return down.includes(rp)
                ? (usage[rp] !== undefined && usage[rp] >= 100 ? `${rp} pool ${usage[rp]}% used (>= ${skipAt}%)` : `${rp} is down`)
                : `${rp} pool ${usage[rp]}% used (>= ${skipAt}%)`;
            }).join(', ');
            skipWhy = detail ? `no judge available (${detail})` : 'no judge configured from a third provider and family';
          } else {
            panel = { builders: [builderA, builderB], judge };
          }
        }
      }
      if (panel) reason += '; risk panel: 2 builders + judge on 3 pools';
      else if (skipWhy) reason += `; panel skipped: ${skipWhy}`;
    }
    return { slice: s.id, task: row.id, model, reviewer: reviewer(model), ...(panel ? { panel } : {}), reason };
  });
}

// ---- pstack: Grok Build slots take their model from the pstack rule (D6 lifted 2026-12-13) ----
// The rule is `role: value` lines; a value is one slug, a comma list (a panel, in preference order), `auto`, or `inherit-parent`.
export function parsePstackRule(text: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const body = text.replace(/^---\n[\s\S]*?\n---\n/, '');
  for (const line of body.split('\n')) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    out[line.slice(0, i).trim()] = line.slice(i + 1).split(',').map(v => v.trim()).filter(Boolean);
  }
  return out;
}

const EFFORT_WORDS = ['low', 'medium', 'high', 'xhigh', 'max'];
// A pstack slug as a Grok Build ref: `gpt-6.3-astra-high-fast` -> `Grok Build (gpt-6.3-astra/high)`; `auto` and
// `inherit-parent` -> `Grok Build (Auto)`. Null when the slug has no effort token.
export function pstackSlugToRef(slug: string): string | null {
  if (slug === 'auto' || slug === 'inherit-parent') return 'Grok Build (Auto)';
  const parts = slug.replace(/-fast$/, '').split('-'), effort = parts.pop()!;
  return EFFORT_WORDS.includes(effort) && parts.length ? `Grok Build (${parts.join('-')}/${LADDER.includes(effort) ? effort : 'high'})` : null;
}

// The ref a slot gets: the first entry of its role that the table can route through Grok Build. A role that is
// missing, or names nothing routable, gets Grok Build (Auto) with a note.
// `floor`: the entry a strong slot keeps when the rule offers no strong model (capability rank 3, the engine's scale).
export function pstackPick(role: string, rule: Record<string, string[]>, t: Table, floor?: string): { ref: string; note?: string } {
  const values = rule[role];
  if (floor) {
    const strong = (values ?? []).map(pstackSlugToRef).find(ref => ref && !refErrors(ref, t).length && (rankOf(parseModelRef(ref), DEFAULT_POLICY) ?? 0) >= 3);
    return strong ? { ref: strong } : { ref: floor, note: `pstack role "${role}" (${values?.join(', ') ?? 'not in the rule'}) names no strong model for a strong slot: kept ${floor}` };
  }
  if (!values?.length) return { ref: 'Grok Build (Auto)', note: `pstack role "${role}" is not in the rule: Grok Build (Auto)` };
  for (const v of values) {
    const ref = pstackSlugToRef(v);
    if (ref && !refErrors(ref, t).length) return { ref };
  }
  return { ref: 'Grok Build (Auto)', note: `pstack role "${role}" (${values.join(', ')}) names no model T3 lists for Grok Build: Grok Build (Auto)` };
}

function slotGet(t: Table, at: string): { get: () => unknown; set: (v: string) => void } | null {
  const k = at.split('.');
  let holder: Record<string, unknown> | unknown[] | undefined;
  let key: string | number;
  if (k[0] === 'rows' && k.length >= 3) {
    const row = t.rows.find(r => r.id === k[1]) as unknown as Record<string, unknown> | undefined;
    if (!row) return null;
    if (k.length === 3) { holder = row; key = k[2]; } else { holder = row[k[2]] as unknown[]; key = Number(k[3]); }
  } else if (k[0] === 'review' && k[1] === 'chains' && k.length === 4) {
    holder = t.review.chains[k[2] as Size]; key = Number(k[3]);
  } else return null;
  if (!holder || (Array.isArray(holder) && (!Number.isInteger(key) || (key as number) >= holder.length))) return null;
  const h = holder as Record<string | number, unknown>;
  if (typeof h[key] !== 'string') return null;
  return { get: () => h[key], set: (v: string) => { h[key] = v; } };
}

// What the pstack rule wants in each slot. `changes` lists the slots whose ref differs from the table.
export function pstackSync(t: Table, ruleText: string): { table: Table; changes: string[]; notes: string[] } {
  const next: Table = JSON.parse(JSON.stringify(t)), rule = parsePstackRule(ruleText), changes: string[] = [], notes: string[] = [];
  for (const slot of next.pstack?.slots ?? []) {
    const ref = slotGet(next, slot.at);
    if (!ref) { notes.push(`pstack slot ${slot.at}: no such model entry`); continue; }
    if (safeProvider(ref.get() as string) !== 'Grok Build') { notes.push(`pstack slot ${slot.at}: holds ${ref.get()}, not a Grok Build model; left unchanged`); continue; }
    const [area, id, size] = slot.at.split('.');
    const strong = area === 'rows' ? next.rows.find(r => r.id === id)?.size === 'strong' : size === 'strong';
    const pick = pstackPick(slot.role, rule, next, strong ? ref.get() as string : undefined);
    if (pick.note) notes.push(`${slot.at}: ${pick.note}`);
    if (ref.get() !== pick.ref) {
      const row = slot.at.startsWith('rows.') ? next.rows.find(r => r.id === slot.at.split('.')[1]) : undefined;
      const lock = row?.locked_by ?? (slot.at.startsWith('review.') ? next.review.locked_by : undefined);
      changes.push(`${slot.at} (${slot.role}): ${ref.get()} -> ${pick.ref}${lock ? ` (locked row: allowed, the pstack rule is the user's own choice; lock ${lock})` : ''}`);
      ref.set(pick.ref);
    }
  }
  return { table: next, changes, notes };
}

export function pstackRulePath(t: Table, override?: string): string {
  return (override ?? process.env.PSTACK_RULE ?? t.pstack?.rule ?? '').replace(/^~(?=\/)/, homedir());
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
export const FACTS_START = '<!-- routing-facts:start -->', FACTS_END = '<!-- routing-facts:end -->';
function splice(md: string, block: string, start: string, end: string, file: string): string {
  const a = md.indexOf(start), b = md.indexOf(end);
  if (a < 0 || b < a) throw new Error(`${file} needs ${start} and ${end}`);
  return `${md.slice(0, a + start.length)}\n${block}\n${md.slice(b)}`;
}
export function spliceTiers(md: string, block: string): string { return splice(md, block, START, END, 'model-tiers.md'); }
export function spliceFacts(md: string, block: string): string { return splice(md, block, FACTS_START, FACTS_END, 'routing.md'); }

// The facts block of routing.md: every number and chain in it comes from the table, so a routing
// change is a JSON edit plus `render --write`, never a prose edit.
export function renderFacts(t: Table): string {
  const tasks = (pick: (r: Row) => string[], name: string) => t.rows.filter(r => pick(r).some(ref => !ref.startsWith('none') && providerText(ref) === name)).map(r => r.id).join(', ') || 'none';
  const locked = (by?: string) => (by ? ` (locked: ${by})` : '');
  const lines = [
    `Generated from \`routing-table.json\` (release ${t.release}, last verified ${t.last_verified}). Do not edit this block; edit the JSON and run \`routing.ts render --write\`.`,
    '',
    '| Provider | Pool | Status | Route | Primary for rows | Fallback for rows | Wave lane in rows |',
    '|---|---|---|---|---|---|---|',
    ...Object.entries(t.providers).map(([name, p]) => `| ${name} | ${p.pool} | ${p.status} | ${p.route ?? 'none'} | ${tasks(r => [r.primary], name)} | ${tasks(r => [r.fallback], name)} | ${tasks(r => r.wave, name)} |`),
    '',
    `- Review chains${locked(t.review.locked_by)}: ${(Object.keys(t.review.chains) as Size[]).map(k => `${k}: ${t.review.chains[k].map(x => `\`${x}\``).join(' > ')}`).join('; ')}.`,
  ];
  if (t.budget) lines.push(`- Pool budget (X1): cheap and mid slices prefer pools under ${t.budget.prefer_under}% used; ${t.budget.steps.map(s => `at ${s.at}% a pool runs ${s.down} effort step${s.down === 1 ? '' : 's'} lower`).join(', ')}; at 100% it is down. Strong slices keep their effort.`);
  if (t.panel) lines.push(`- Risk panel (X3)${locked(t.panel.locked_by)}: rows ${t.panel.rows.map(r => `\`${r}\``).join(', ')}; skipped when a required pool is at or above ${t.panel.skip_at}% used.`);
  if (t.balance) lines.push(`- Balance targets${locked(t.balance.locked_by)}: ${Object.entries(t.balance.pools).map(([pool, b]) => `${pool} ${b.target}%`).join(', ')}.`);
  return lines.join('\n');
}

// Row-level diff of a proposed table against the current one, for the refresh approval step.
export function diffTables(cur: Table, next: Table): string[] {
  const out: string[] = [];
  const keys = ['task', 'size', 'primary', 'fallback', 'wave', 'escalate'] as const;
  for (const r of next.rows) {
    const o = cur.rows.find(x => x.id === r.id);
    if (!o) { out.push(`+ ${r.id}: ${r.primary} (new row; ${r.basis})`); continue; }
    const lock = o.locked_by ? `! LOCKED (${o.locked_by}) ` : '';
    for (const k of keys) if (JSON.stringify(o[k]) !== JSON.stringify(r[k])) out.push(`${lock}~ ${r.id}.${k}: ${JSON.stringify(o[k])} -> ${JSON.stringify(r[k])} (${r.basis})`);
    if (o.locked_by && o.locked_by !== r.locked_by) out.push(`! LOCKED (${o.locked_by}) ~ ${r.id}.locked_by: ${JSON.stringify(o.locked_by)} -> ${JSON.stringify(r.locked_by ?? null)}`);
  }
  for (const o of cur.rows) if (!next.rows.some(r => r.id === o.id)) out.push(`${o.locked_by ? `! LOCKED (${o.locked_by}) ` : ''}- ${o.id}: removed`);
  if (JSON.stringify(cur.review) !== JSON.stringify(next.review)) out.push(`${cur.review.locked_by ? `! LOCKED (${cur.review.locked_by}) ` : ''}~ review chains changed`);
  if (JSON.stringify(cur.balance) !== JSON.stringify(next.balance)) out.push(`${cur.balance?.locked_by ? `! LOCKED (${cur.balance.locked_by}) ` : ''}~ balance targets changed`);
  if (JSON.stringify(cur.panel) !== JSON.stringify(next.panel)) out.push(`${cur.panel?.locked_by ? `! LOCKED (${cur.panel.locked_by}) ` : ''}~ panel config changed`);
  if (JSON.stringify(cur.replacement_pool) !== JSON.stringify(next.replacement_pool)) out.push(`~ replacement_pool: ${JSON.stringify(next.replacement_pool)}`);
  return out;
}

// The table the planner routes from: the committed JSON with the pstack rule applied to its Grok Build slots, so a
// setup-pstack run takes effect at once with no edit here. An overlay that breaks a table rule is refused: the
// committed values stay and check reports why. `pstack --write` refreshes the committed snapshot and the docs block.
export function routedTable(t: Table, ruleText?: string | null): { table: Table; status: string; changes: string[]; errors: string[]; notes: string[] } {
  if (ruleText === undefined) { const p = pstackRulePath(t); ruleText = p && existsSync(p) ? readFileSync(p, 'utf8') : null; }
  if (ruleText === null) return { table: t, status: 'no pstack rule on this machine: Grok Build slots keep their table values', changes: [], errors: [], notes: [] };
  const sync = pstackSync(t, ruleText);
  if (!sync.changes.length) return { table: t, status: 'in sync', changes: [], errors: [], notes: sync.notes };
  const errs = validateTable(sync.table);
  if (errs.length) return { table: t, status: 'REFUSED: the pstack rule breaks a table rule; committed values used', changes: sync.changes, errors: errs.map(e => `pstack overlay: ${e}`), notes: sync.notes };
  return { table: sync.table, status: `pstack overrides ${sync.changes.length} Grok Build slot(s) at run time; run routing.ts pstack --write to refresh the committed snapshot`, changes: sync.changes, errors: [], notes: sync.notes };
}

// ---- Idea 4: balance report (pool share against target, plus weekly usage and 5-hour caps from the JSONL log) ----
export function parseBalanceLog(text: string): BalanceLogEntry[] {
  const out: BalanceLogEntry[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    out.push(JSON.parse(line) as BalanceLogEntry);
  }
  return out;
}

export function balanceReport(
  t: Table,
  opts: { logLines?: BalanceLogEntry[]; plan?: { id: string; task: string }[]; today?: Date } = {},
): BalanceReport {
  if (!t.balance?.pools) throw new Error('routing table has no balance block');
  const todayMs = (opts.today ?? new Date()).getTime();
  const weekAgoMs = todayMs - 7 * 86_400_000;
  const shareSource: 'plan' | 'primaries' = opts.plan?.length ? 'plan' : 'primaries';
  const counts: Record<string, number> = {};
  let total = 0;
  if (opts.plan?.length) {
    for (const pick of assignWave(opts.plan, t)) {
      if (!pick.model) continue;
      const p = safeProvider(pick.model);
      if (p) { counts[p] = (counts[p] ?? 0) + 1; total++; }
    }
  } else {
    const shares = primaryShares(t);
    for (const [p, n] of Object.entries(shares)) { counts[p] = n; total += n; }
  }

  const byPool: Record<string, BalanceLogEntry[]> = {};
  for (const entry of opts.logLines ?? []) {
    let key: string;
    try { key = normalizeProvider(entry.pool, t); } catch { continue; }
    (byPool[key] ??= []).push(entry);
  }

  const rows: PoolBalanceRow[] = [];
  for (const [pool, cfg] of Object.entries(t.balance.pools)) {
    const shareRaw = total > 0 ? ((counts[pool] ?? 0) / total) * 100 : 0; // compare unrounded; round only for display
    const share = Math.round(shareRaw);
    const entries = byPool[pool] ?? [];
    const weekEntries = entries.filter(e => e.window === 'week');
    let weekUsed: number | null = null;
    let weekDay: number | null = null;
    let observedAt: string | null = null;
    if (weekEntries.length) {
      // latest capture by time, not by string order: ISO texts with other offsets do not sort as times
      const msOf = (e: BalanceLogEntry) => { const v = Date.parse(e.at ?? e.observed_at ?? ''); return Number.isNaN(v) ? -Infinity : v; };
      const latestMs = Math.max(...weekEntries.map(msOf));
      const latestBatch = latestMs > -Infinity ? weekEntries.filter(e => msOf(e) === latestMs) : [weekEntries[weekEntries.length - 1]];
      const readable = latestBatch.filter(e => e.status === 'read' && typeof e.used_pct === 'number' && Number.isFinite(e.used_pct));
      if (readable.length) {
        const best = readable.reduce((a, b) => ((b.used_pct as number) > (a.used_pct as number) ? b : a));
        weekUsed = best.used_pct as number;
        weekDay = typeof best.week_day === 'number' ? best.week_day : null;
        observedAt = best.observed_at ?? best.at ?? null;
      } else {
        const last = latestBatch[latestBatch.length - 1];
        observedAt = last.observed_at ?? last.at ?? null;
      }
    }

    // one cap per 5-hour window: readings that share a reset time are the same cap; an unknown reading is no cap
    const capKeys = new Set(entries.filter(e => {
      if (e.window !== '5h' || e.status !== 'read') return false;
      const capped = e.reached === true || (typeof e.used_pct === 'number' && e.used_pct >= 100);
      if (!capped) return false;
      const rawTs = e.observed_at ?? e.at;
      if (!rawTs) return false;
      const ts = Date.parse(rawTs);
      return !Number.isNaN(ts) && ts <= todayMs && ts >= weekAgoMs;
    }).map(e => `${e.sub_pool ?? ''}|${e.resets_at ?? e.observed_at ?? e.at}`));
    const fiveHourCaps = capKeys.size;

    const under: string[] = [];
    const over: string[] = [];
    if (cfg.under?.share_below !== undefined && shareRaw < cfg.under.share_below)
      under.push(`share ${Number(shareRaw.toFixed(1))}% < ${cfg.under.share_below}%`);
    if (cfg.under?.week_below !== undefined && weekUsed !== null && weekDay !== null && weekDay >= (cfg.under.from_day ?? 1) && weekUsed < cfg.under.week_below)
      under.push(`week ${weekUsed}% < ${cfg.under.week_below}% on day ${weekDay}`);
    if (cfg.over?.week_at !== undefined && weekUsed !== null && weekUsed >= cfg.over.week_at)
      over.push(`week ${weekUsed}% >= ${cfg.over.week_at}%`);
    if (cfg.over?.five_hour_caps !== undefined && fiveHourCaps >= cfg.over.five_hour_caps)
      over.push(`${fiveHourCaps} 5h caps in 7d >= ${cfg.over.five_hour_caps}`);

    const status: PoolBalanceRow['status'] = under.length && over.length ? 'UNDER+OVER' : over.length ? 'OVER' : under.length ? 'UNDER' : 'OK';
    rows.push({ pool, target: cfg.target, share, week_used: weekUsed, week_day: weekDay, observed_at: observedAt, five_hour_caps: fiveHourCaps, status, under, over });
  }

  const underPools = rows.filter(r => r.under.length).map(r => r.pool);
  const overPools = rows.filter(r => r.over.length).map(r => r.pool);
  const proposed: string[] = [];
  if (overPools.length && underPools.length) {
    proposed.push(`shift work off ${overPools.join(', ')} toward ${underPools.join(', ')}`);
  } else {
    for (const p of overPools) proposed.push(`shift a row or wave lane off ${p}`);
    for (const p of underPools) proposed.push(p === 'Claude' ? `route more strong or mid work to ${p}` : `move a mid row's primary toward ${p}`);
  }
  return { share_source: shareSource, rows, proposed };
}

export function formatBalanceReport(report: BalanceReport): string {
  const lines: string[] = [];
  if (report.share_source === 'primaries') lines.push('share = table primaries, not planned work');
  for (const r of report.rows) {
    const obs = r.observed_at ? ` (${r.observed_at.slice(0, 10)})` : '';
    const usage = r.week_used === null ? `unknown${obs}` : `${r.week_used}%${obs}`;
    const flags: string[] = [];
    if (r.under.length) flags.push(`UNDER: ${r.under.join(', ')}`);
    if (r.over.length) flags.push(`OVER: ${r.over.join(', ')}`);
    lines.push(`${r.pool}: target ${r.target}%, share ${r.share}%, week ${usage}, ${flags.length ? flags.join('; ') : 'OK'}`);
  }
  lines.push(`proposed: ${report.proposed.length ? report.proposed.join('; ') : 'none (no pool flagged)'}`);
  return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2), cmd = argv[0], t = loadTable();
  const usage = (msg?: string): never => {
    if (msg) console.error(msg);
    console.error('usage: routing.ts check | render [--write] | assign "1:scoped-code,2:ui" [--down Codex,Claude] [--usage SNAPSHOT.json] [--telemetry FILE[,FILE]|none] | diff PROPOSED.json | pstack [--write] [--rule FILE] | balance [--log FILE] [--plan SPEC] [--today ISO]');
    process.exit(2);
  };
  const flag = (name: string) => { const i = argv.indexOf(name); if (i < 0) return undefined; const v = argv[i + 1]; if (!v || v.startsWith('--')) usage(`${name} needs a value`); return v; };
  const positional = argv.slice(1).filter((a, i, all) => !a.startsWith('--') && !['--down', '--rule', '--usage', '--telemetry', '--log', '--plan', '--today'].includes(all[i - 1]));
  if (cmd === 'check') {
    let errs = validateTable(t);
    const st = staleness(t);
    let tiersFresh = false;
    try {
      tiersFresh = readFileSync(TIERS_URL, 'utf8') === spliceTiers(readFileSync(TIERS_URL, 'utf8'), render(t))
        && readFileSync(FACTS_URL, 'utf8') === spliceFacts(readFileSync(FACTS_URL, 'utf8'), renderFacts(t));
    } catch (e) { errs = [...errs, `render: ${(e as Error).message}`]; }
    const live = routedTable(t);
    errs = [...errs, ...live.errors];
    const pstack = live.status;
    console.log(JSON.stringify({ ok: !errs.length && tiersFresh, stale: st.stale, days_since_verified: st.days, stale_after_days: st.stale_after_days,
      next: st.stale ? 'STALE: run the refresh-models skill before you route' : 'fresh', model_tiers_block: tiersFresh ? 'fresh' : 'model-tiers.md or routing.md is out of date: run routing.ts render --write', pstack, pstack_changes: live.changes, pstack_notes: live.notes,
      shares: primaryShares(t), pending_models: t.pending_models.map(m => `${m.provider} ${m.model}: ${m.status}`), errors: errs }, null, 2));
    process.exit(errs.length || !tiersFresh ? 1 : 0);
  } else if (cmd === 'render') {
    const errs = validateTable(t);
    if (errs.length) usage(`the table is invalid; fix it first:\n${errs.join('\n')}`);
    if (argv.includes('--write')) {
      writeFileSync(TIERS_URL, spliceTiers(readFileSync(TIERS_URL, 'utf8'), render(t)));
      writeFileSync(FACTS_URL, spliceFacts(readFileSync(FACTS_URL, 'utf8'), renderFacts(t)));
    } else console.log(`${render(t)}\n\n${renderFacts(t)}`);
  } else if (cmd === 'assign') {
    const spec = positional[0];
    if (!spec) usage('assign needs a slice list such as "1:scoped-code,2:ui"');
    const down = (flag('--down') ?? '').split(',').map(x => x.trim()).filter(Boolean);
    const slices = spec.split(',').filter(Boolean).map(x => { const [id, task] = x.split(':'); if (!id || !task) usage(`bad slice "${x}": write id:row`); return { id, task }; });
    const usageFile = flag('--usage');
    const live = routedTable(t).table;
    // closed loop: telemetry the engine recorded counts with any snapshot. Default: every plans/*.telemetry.jsonl here.
    const tflag = flag('--telemetry');
    const { rows, warnings } = tflag === 'none' ? { rows: [], warnings: [] } : readTelemetryFiles(tflag ? tflag.split(',') : undefined);
    for (const w of warnings) console.error(w);
    const used = mergeUsage(usageFile ? poolUsage(JSON.parse(readFileSync(usageFile, 'utf8')), live) : {}, telemetryUsage(rows, live));
    console.log(JSON.stringify(assignWave(slices, live, down, used), null, 2));
  } else if (cmd === 'diff') {
    if (!positional[0]) usage('diff needs the proposed table file');
    const d = diffTables(t, loadTable(positional[0]));
    console.log(d.join('\n') || 'no routing change');
    if (d.some(x => x.startsWith('! LOCKED'))) { console.error('a locked row or chain changes: apply only after the user approves that lock by name'); process.exit(3); }
  } else if (cmd === 'pstack') {
    const rulePath = pstackRulePath(t, flag('--rule'));
    if (!rulePath || !existsSync(rulePath)) usage(`no pstack rule at "${rulePath}": run setup-pstack in Grok Build, or pass --rule FILE`);
    const sync = pstackSync(t, readFileSync(rulePath, 'utf8'));
    const errs = validateTable(sync.table);
    console.log(JSON.stringify({ rule: rulePath, changes: sync.changes, notes: sync.notes, errors: errs }, null, 2));
    if (errs.length) process.exit(1);
    if (argv.includes('--write') && sync.changes.length) {
      writeFileSync(TABLE_URL, JSON.stringify(sync.table, null, 2) + '\n');
      writeFileSync(TIERS_URL, spliceTiers(readFileSync(TIERS_URL, 'utf8'), render(sync.table)));
      writeFileSync(FACTS_URL, spliceFacts(readFileSync(FACTS_URL, 'utf8'), renderFacts(sync.table)));
    }
  } else if (cmd === 'balance') {
    const logFile = flag('--log');
    const planSpec = flag('--plan');
    const todayRaw = flag('--today');
    const today = todayRaw ? new Date(todayRaw) : new Date();
    if (Number.isNaN(today.getTime())) usage(`bad --today date "${todayRaw}"`);
    const plan = planSpec ? planSpec.split(',').filter(Boolean).map(x => { const [id, task] = x.split(':'); if (!id || !task) usage(`bad slice "${x}": write id:row`); return { id, task }; }) : undefined;
    const logLines = logFile ? parseBalanceLog(readFileSync(logFile, 'utf8')) : [];
    const live = routedTable(t).table;
    console.log(formatBalanceReport(balanceReport(live, { logLines, plan, today })));
  } else usage();
}
