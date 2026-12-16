import { closeSync, constants, existsSync, lstatSync, openSync, readdirSync, readFileSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { redact } from './guard.ts';
import { parseSnapshot } from './usage.ts';

// Run telemetry: one JSON line per task boundary, next to the journal (plans/<slug>.telemetry.jsonl). The journal stays
// the source of truth for state; these rows are a small append-only record that the pool budget reads
// (multi-agent-planning/scripts/routing.ts assign). No number is invented: `tokens` is the lead's --tokens estimate or
// null, and `pools` holds only a usage the lead observed (ae usage --snapshot) or a quota or rate stop (ae interrupt).
export const TELEMETRY_VERSION = 1;
export type TelemetryEvent = 'work' | 'review' | 'verify' | 'usage' | 'interrupt';
export type TelemetryRow = {
  v: typeof TELEMETRY_VERSION; at: string; plan?: string; slice?: string; event: TelemetryEvent;
  provider?: string; model?: string; effort?: string; outcome?: string; retries?: number; tokens: number | null;
  // pool -> used percent (0 to 100), keyed by the agent or driver name as observed, such as "Codex" or "claudeAgent"
  pools?: Record<string, number>; resetAt?: string;
};

export const telemetryPath = (planPath: string) => planPath.replace(/\.md$/, '') + '.telemetry.jsonl';

// Appends rows. A failure never blocks a state move and is never hidden: the caller puts the warning in its output.
export function appendTelemetry(file: string, rows: TelemetryRow[]): string | undefined {
  if (!rows.length) return undefined;
  try {
    // Redact each string value and each pool name: redacting the serialized line would mask the "tokens" key's number
    // as a secret. O_NOFOLLOW: a planted link at the file's path is refused, never followed out of the repo.
    const line = (r: TelemetryRow) => JSON.stringify({ ...r, ...(r.pools ? { pools: Object.fromEntries(Object.entries(r.pools).map(([k, v]) => [redact(k), v])) } : {}) },
      (_k, v) => (typeof v === 'string' ? redact(v) : v)) + '\n';
    const fd = openSync(file, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
    try { writeSync(fd, rows.map(line).join('')); } finally { closeSync(fd); }
    return undefined;
  } catch (e) {
    return redact(`telemetry not written to ${file}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// Reads rows. A line that is not a version-1 row is counted in `skipped`, never guessed at.
export function readTelemetry(file: string): { rows: TelemetryRow[]; skipped: number } {
  if (!existsSync(file)) return { rows: [], skipped: 0 };
  const rows: TelemetryRow[] = [];
  let skipped = 0;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (r?.v === TELEMETRY_VERSION && typeof r.at === 'string' && typeof r.event === 'string') rows.push(r); else skipped++;
    } catch { skipped++; }
  }
  return { rows, skipped };
}

// Reads several telemetry files for routing. With no list, every regular *.telemetry.jsonl file in DIR, in name order.
// A file that cannot be read, and any skipped line, is a warning: the budget then runs on what was read, never on a guess.
export function readTelemetryFiles(files: string[] | undefined, dir = 'plans'): { rows: TelemetryRow[]; warnings: string[] } {
  const warnings: string[] = [];
  let list = files;
  if (!list) {
    try { list = statSync(dir).isDirectory() ? readdirSync(dir).filter(f => f.endsWith('.telemetry.jsonl')).sort().map(f => join(dir, f)) : []; }
    catch { list = []; }
    list = list.filter(f => { try { return lstatSync(f).isFile(); } catch { return false; } });
  }
  const rows: TelemetryRow[] = [];
  for (const f of list) {
    try {
      const r = readTelemetry(f);
      rows.push(...r.rows);
      if (r.skipped) warnings.push(`telemetry ${f}: ${r.skipped} line(s) skipped, not version-${TELEMETRY_VERSION} rows`);
    } catch (e) { warnings.push(redact(`telemetry ${f} not read: ${e instanceof Error ? e.message : String(e)}`)); }
  }
  return { rows, warnings };
}

export function parseTokens(v: string | undefined): number | null {
  if (v === undefined) return null;
  const n = Number(v);
  if (v.trim() === '' || !Number.isInteger(n) || n < 0) throw new Error('--tokens must be a whole number of tokens, 0 or more (an estimate you observed)');
  return n;
}

// The highest used percent per agent in a usage snapshot (the file `ae usage --snapshot` reads). Context limits are
// per session, not per pool, so they are left out, as routing's poolUsage does.
export function snapshotPools(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [agent, u] of Object.entries(parseSnapshot(raw).agents)) {
    const pcts = (u.limits ?? []).filter(l => l.kind !== 'context').map(l => (l.reached ? 100 : typeof l.usedPct === 'number' ? l.usedPct : NaN)).filter(n => !Number.isNaN(n));
    if (pcts.length) out[agent] = Math.max(...pcts);
  }
  return out;
}
