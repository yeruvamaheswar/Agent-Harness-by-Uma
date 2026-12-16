// Usage report: price-weighted token use per session, read from local agent transcripts.
// Claude Code: ~/.claude/projects/<project>/<session>.jsonl, and <session>/subagents/*.jsonl for children.
// Codex: ~/.codex/sessions/YYYY/MM/DD/*.jsonl (token_usage_record or token_count lines).
// Nothing is sent anywhere. The output is a summary; it never echoes transcript text.
import { readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

export type Tokens = { uncached: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number; output: number };
export type Weights = Tokens;

// Relative units, not dollars: base input = 1. These are the published Anthropic multipliers
// (cache read 0.1x, 5-minute cache write 1.25x, 1-hour cache write 2x) and a 5x output ratio.
// Override them with --weights FILE when a provider or price list differs.
export const DEFAULT_WEIGHTS: Weights = { uncached: 1, cacheRead: 0.1, cacheWrite5m: 1.25, cacheWrite1h: 2, output: 5 };

const ZERO: Tokens = { uncached: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, output: 0 };
const KEYS = Object.keys(ZERO) as (keyof Tokens)[];

export function units(t: Tokens, w: Weights = DEFAULT_WEIGHTS): number {
  return KEYS.reduce((sum, k) => sum + t[k] * w[k], 0);
}
export function addTokens(a: Tokens, b: Tokens): Tokens {
  return Object.fromEntries(KEYS.map((k) => [k, a[k] + b[k]])) as Tokens;
}
const inputOf = (t: Tokens) => t.uncached + t.cacheRead + t.cacheWrite5m + t.cacheWrite1h;

export type RequestUsage = { model: string | null; tokens: Tokens; context: number };
export type SessionUsage = {
  file: string;
  platform: 'claude' | 'codex';
  kind: 'lead' | 'child';
  project: string;
  requests: RequestUsage[];
  toolText: Record<string, number>; // characters of text tool results, by tool name
  toolCalls: Record<string, number>;
  toolImages: Record<string, number>;
};

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function lines(text: string): Json[] {
  const out: Json[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const value: unknown = JSON.parse(line);
      if (value !== null && typeof value === 'object') out.push(value as Json);
    } catch {
      // a partial last line while the session is still writing
    }
  }
  return out;
}

function claudeTokens(usage: Json): Tokens {
  const creation = obj(usage.cache_creation);
  const w1h = num(creation.ephemeral_1h_input_tokens);
  const w5m = 'ephemeral_5m_input_tokens' in creation ? num(creation.ephemeral_5m_input_tokens) : Math.max(num(usage.cache_creation_input_tokens) - w1h, 0);
  return { uncached: num(usage.input_tokens), cacheRead: num(usage.cache_read_input_tokens), cacheWrite5m: w5m, cacheWrite1h: w1h, output: num(usage.output_tokens) };
}

// Claude Code writes one line per content block, and every line of one API response repeats its usage.
// So requests are counted once per message id (or request id), not once per line.
export function parseClaudeSession(text: string, file: string, kind: 'lead' | 'child' = 'lead'): SessionUsage {
  const s: SessionUsage = { file, platform: 'claude', kind, project: '', requests: [], toolText: {}, toolCalls: {}, toolImages: {} };
  const seen = new Set<string>(), names = new Map<string, string>();
  for (const row of lines(text)) {
    if (!s.project && typeof row.cwd === 'string') s.project = basename(row.cwd);
    const message = obj(row.message), content = Array.isArray(message.content) ? message.content : [];
    for (const raw of content) {
      const block = obj(raw);
      if (block.type === 'tool_use' && typeof block.id === 'string') names.set(block.id, String(block.name));
      if (block.type === 'tool_result') {
        const name = names.get(String(block.tool_use_id)) ?? 'unknown';
        s.toolCalls[name] = (s.toolCalls[name] ?? 0) + 1;
        const parts = Array.isArray(block.content) ? block.content.map(obj) : [{ type: 'text', text: block.content }];
        for (const part of parts) {
          if (part.type === 'image') s.toolImages[name] = (s.toolImages[name] ?? 0) + 1;
          else s.toolText[name] = (s.toolText[name] ?? 0) + (str(part.text)?.length ?? 0);
        }
      }
    }
    const usage = obj(message.usage);
    if (!Object.keys(usage).length) continue;
    const id = str(message.id) ?? str(row.requestId);
    if (id !== null) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    const tokens = claudeTokens(usage);
    s.requests.push({ model: str(message.model), tokens, context: inputOf(tokens) });
  }
  return s;
}

// Codex input_tokens includes the cached part, so uncached = input - cached.
export function parseCodexSession(text: string, file: string): SessionUsage {
  const s: SessionUsage = { file, platform: 'codex', kind: 'lead', project: '', requests: [], toolText: {}, toolCalls: {}, toolImages: {} };
  const seen = new Set<string>();
  const rows=lines(text);
  // Some versions emit both formats. Response records have stable IDs and model names.
  const records=rows.some(row=>row.type==='token_usage_record');
  for (const row of rows) {
    const payload = obj(row.payload);
    if (!s.project && typeof payload.cwd === 'string') s.project = basename(payload.cwd);
    const info=obj(payload.info);
    if (records ? row.type!=='token_usage_record' : row.type!=='event_msg'||payload.type!=='token_count') continue;
    const u=obj(records?payload.usage:info.last_token_usage);
    if(typeof u.input_tokens!=='number'||typeof u.output_tokens!=='number')continue;
    const total=obj(info.total_token_usage);
    const id=records?str(payload.response_id):JSON.stringify([total.total_tokens,total.input_tokens,total.output_tokens,
      Object.keys(total).length?null:row.timestamp??u]);
    if (id !== null) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    const input = num(u.input_tokens), cached = num(u.cached_input_tokens);
    const tokens: Tokens = { uncached: Math.max(input - cached, 0), cacheRead: cached, cacheWrite5m: num(u.cache_write_input_tokens), cacheWrite1h: 0, output: num(u.output_tokens) };
    s.requests.push({ model: str(payload.model), tokens, context: input });
  }
  return s;
}

// A switch is a change of model between two consecutive requests of one session.
export function modelSwitches(s: SessionUsage): number {
  let previous: string | null = null, count = 0;
  for (const r of s.requests) {
    if (r.model === null || r.model === '<synthetic>') continue;
    if (previous !== null && r.model !== previous) count++;
    previous = r.model;
  }
  return count;
}

function percentile(sorted: number[], p: number): number {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0;
}
const pct = (part: number, whole: number) => (whole ? Math.round((1000 * part) / whole) / 10 : 0);

export function summarize(sessions: SessionUsage[], weights: Weights = DEFAULT_WEIGHTS) {
  const used = sessions.filter((s) => s.requests.length);
  let tokens = { ...ZERO };
  const lead: number[] = [], models: Record<string, number> = {}, text: Record<string, number> = {}, calls: Record<string, number> = {}, images: Record<string, number> = {};
  let switches = 0, sessionsWithSwitch = 0, requests = 0;
  for (const s of used) {
    for (const r of s.requests) {
      tokens = addTokens(tokens, r.tokens);
      requests++;
      if (r.model) models[r.model] = (models[r.model] ?? 0) + 1;
      if (s.kind === 'lead') lead.push(r.context);
    }
    const n = modelSwitches(s);
    switches += n;
    if (n) sessionsWithSwitch++;
    for (const [k, v] of Object.entries(s.toolText)) text[k] = (text[k] ?? 0) + v;
    for (const [k, v] of Object.entries(s.toolCalls)) calls[k] = (calls[k] ?? 0) + v;
    for (const [k, v] of Object.entries(s.toolImages)) images[k] = (images[k] ?? 0) + v;
  }
  lead.sort((a, b) => a - b);
  const input = inputOf(tokens), total = units(tokens, weights), leadInput = lead.reduce((a, b) => a + b, 0);
  const share = Object.fromEntries(KEYS.map((k) => [k, pct(tokens[k] * weights[k], total)])) as Tokens;
  const textTotal = Object.values(text).reduce((a, b) => a + b, 0);
  const tools = Object.keys({ ...calls, ...images })
    .map((name) => ({ name, calls: calls[name] ?? 0, textChars: text[name] ?? 0, textShare: pct(text[name] ?? 0, textTotal), images: images[name] ?? 0 }))
    .sort((a, b) => b.textChars - a.textChars || b.images - a.images)
    .slice(0, 10);
  const top = used
    .map((s) => ({ file: s.file, project: s.project, kind: s.kind, requests: s.requests.length, units: Math.round(s.requests.reduce((sum, r) => sum + units(r.tokens, weights), 0)) }))
    .sort((a, b) => b.units - a.units)
    .slice(0, 5);
  return {
    sessions: { total: used.length, lead: used.filter((s) => s.kind === 'lead').length, child: used.filter((s) => s.kind === 'child').length, withModelSwitch: sessionsWithSwitch },
    requests,
    modelSwitches: switches,
    tokens,
    weights,
    units: Math.round(total),
    unitsPerSession: used.length ? Math.round(total / used.length) : 0,
    unitShare: share, // percent of weighted units per token class
    cacheReadShareOfInput: pct(tokens.cacheRead, input),
    leadContext: { p50: percentile(lead, 0.5), p90: percentile(lead, 0.9), max: lead.at(-1) ?? 0, shareAbove200k: pct(lead.filter((c) => c > 200_000).reduce((a, b) => a + b, 0), leadInput) },
    models,
    tools,
    topSessions: top,
  };
}
export type UsageSummary = ReturnType<typeof summarize>;

async function walk(dir: string, keep: (path: string) => boolean, depth: number): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return [];
    throw e;
  });
  const out: string[] = [];
  for (const e of entries) {
    const path = join(dir, e.name);
    if (e.isDirectory() && depth > 0) out.push(...(await walk(path, keep, depth - 1)));
    else if (e.isFile() && keep(path)) out.push(path);
  }
  return out;
}

async function newest(files: string[], last: number) {
  const dated = await Promise.all(files.map(async (f) => ({ f, t: (await stat(f)).mtimeMs })));
  return dated.sort((a, b) => b.t - a.t).slice(0, last).map((x) => x.f);
}

export type ReportOptions = { claudeDir?: string; codexDir?: string; last?: number; weights?: Weights };

export async function usageReport(o: ReportOptions = {}) {
  const claudeDir = o.claudeDir ?? join(homedir(), '.claude/projects'), codexDir = o.codexDir ?? join(homedir(), '.codex/sessions');
  const last = o.last ?? 200;
  // projects/<p>/<s>.jsonl are lead sessions; projects/<p>/<s>/subagents/*.jsonl are children.
  const claudeFiles = await newest(await walk(claudeDir, (p) => p.endsWith('.jsonl'), 3), last);
  const codexFiles = await newest(await walk(codexDir, (p) => p.endsWith('.jsonl'), 4), last);
  const claude = await Promise.all(claudeFiles.map(async (f) => parseClaudeSession(await readFile(f, 'utf8'), f, basename(dirname(f)) === 'subagents' ? 'child' : 'lead')));
  const codex = await Promise.all(codexFiles.map(async (f) => parseCodexSession(await readFile(f, 'utf8'), f)));
  return { claude: summarize(claude, o.weights), codex: summarize(codex, o.weights) };
}

export function parseWeights(text: string): Weights {
  const parsed: unknown = JSON.parse(text);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Weights must be a JSON object, for example {"cacheRead":0.25}.');
  const raw = parsed as Json;
  const unknown = Object.keys(raw).filter((k) => !KEYS.includes(k as keyof Tokens));
  if (unknown.length) throw new Error(`Unknown weight ${unknown[0]}. Use ${KEYS.join(', ')}.`);
  const w = { ...DEFAULT_WEIGHTS };
  for (const k of KEYS) if (k in raw) {
    if (typeof raw[k] !== 'number' || raw[k] < 0) throw new Error(`Weight ${k} must be a number of 0 or more.`);
    w[k] = raw[k];
  }
  return w;
}

const k = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

export function formatUsageReport(r: Awaited<ReturnType<typeof usageReport>>): string {
  const out: string[] = [];
  for (const [name, s] of [['Claude Code', r.claude], ['Codex', r.codex]] as const) {
    out.push(`${name}: ${s.sessions.total} sessions (${s.sessions.lead} lead, ${s.sessions.child} child), ${s.requests} requests`);
    if (!s.requests) continue;
    out.push(`  weighted units ${k(s.units)} (${k(s.unitsPerSession)} per session); share: cache read ${s.unitShare.cacheRead}%, cache write ${Math.round((s.unitShare.cacheWrite5m + s.unitShare.cacheWrite1h) * 10) / 10}%, output ${s.unitShare.output}%, uncached ${s.unitShare.uncached}%`);
    out.push(`  cache reads are ${s.cacheReadShareOfInput}% of input tokens`);
    out.push(`  lead context per request: p50 ${k(s.leadContext.p50)}, p90 ${k(s.leadContext.p90)}, max ${k(s.leadContext.max)}; ${s.leadContext.shareAbove200k}% of lead input is in requests above 200k`);
    out.push(`  model switches: ${s.modelSwitches} in ${s.sessions.withModelSwitch} sessions`);
    if (s.tools.length) out.push(`  tool results (text share, calls, images): ${s.tools.map((t) => `${t.name} ${t.textShare}% ${t.calls} ${t.images}`).join('; ')}`);
    out.push(`  top sessions by units: ${s.topSessions.map((t) => `${t.project || basename(t.file)} ${k(t.units)}`).join('; ')}`);
  }
  out.push('Units are relative (base input = 1), per the weights in --json output. Per completed task: see eval compare, costUnitsPerPass.');
  return out.join('\n');
}
