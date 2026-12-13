// Usage capture: reads each subscription pool's used % without spending model quota,
// appends JSONL entries to <state>/usage-log.jsonl, and writes <state>/usage-snapshot.json.
// Usage: node --experimental-strip-types usage-capture.ts [--state DIR] [--grok PCT] [--dry-run]
import { execFile as execFileCb } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import type { Limit, Snapshot } from '../../autonomous-engineering/scripts/usage.ts';

const execFileAsync = promisify(execFileCb);

export type Pool = 'Claude' | 'Codex' | 'Antigravity' | 'Grok Build';
export type Window = '5h' | 'week' | 'week-fable';

export type LogEntry = {
  at: string;
  pool: Pool;
  sub_pool: string | null;
  window: Window;
  used_pct: number | null;
  reached: boolean;
  resets_at: string | null;
  week_day: number | null;
  status: 'read' | 'unknown';
  source: string;
  observed_at: string;
  note: string | null;
};

export type ExecFn = (
  cmd: string,
  args: string[],
  opts: { timeout: number; cwd: string },
) => Promise<{ stdout: string; stderr: string }>;

const defaultExec: ExecFn = async (cmd, args, opts) => {
  const { stdout, stderr } = await execFileAsync(cmd, args, {
    timeout: opts.timeout,
    cwd: opts.cwd,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
  });
  return { stdout: String(stdout ?? ''), stderr: String(stderr ?? '') };
};

const EXEC_TIMEOUT_MS = 90_000;
const DAY_MS = 86_400_000;

export function computeWeekDay(resetsAtIso: string | null, nowIso: string): number | null {
  if (!resetsAtIso) return null;
  const resetMs = Date.parse(resetsAtIso);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(resetMs) || !Number.isFinite(nowMs) || resetMs <= nowMs) return null;
  const raw = 7 - Math.ceil((resetMs - nowMs) / DAY_MS) + 1;
  return Math.max(1, Math.min(7, raw));
}

function unknownEntry(pool: Pool, source: string, nowIso: string, note: string): LogEntry {
  return {
    at: nowIso,
    pool,
    sub_pool: null,
    window: 'week',
    used_pct: null,
    reached: false,
    resets_at: null,
    week_day: null,
    status: 'unknown',
    source,
    observed_at: nowIso,
    note,
  };
}

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

// Parse Claude reset text like "Dec 13 at 7:20pm (UTC)" or "Dec 17 at 11pm (UTC)".
function parseClaudeReset(text: string, nowIso: string): string | null {
  const m = text.match(/resets\s+([A-Za-z]{3})\s+(\d{1,2})\s+at\s+(\d{1,2})(?::(\d{2}))?(am|pm)\s*\(UTC\)/i);
  if (!m) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (month === undefined) return null;
  const day = Number(m[2]);
  let hour = Number(m[3]);
  const minute = m[4] ? Number(m[4]) : 0;
  const ampm = m[5].toLowerCase();
  if (ampm === 'pm' && hour < 12) hour += 12;
  if (ampm === 'am' && hour === 12) hour = 0;

  const now = new Date(nowIso);
  let year = now.getUTCFullYear();
  let dt = new Date(Date.UTC(year, month, day, hour, minute, 0));
  if (Number.isNaN(dt.getTime())) return null;
  if (dt.getTime() < now.getTime() - 180 * DAY_MS) {
    dt = new Date(Date.UTC(year + 1, month, day, hour, minute, 0));
  }
  return dt.toISOString();
}

export function parseClaudeUsage(text: string, nowIso: string): LogEntry[] {
  const entries: LogEntry[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const session = line.match(/^Current session:\s*(\d+(?:\.\d+)?)%\s*used/i);
    if (session) {
      const usedPct = Number(session[1]);
      const resetsAt = parseClaudeReset(line, nowIso);
      entries.push({
        at: nowIso,
        pool: 'Claude',
        sub_pool: null,
        window: '5h',
        used_pct: usedPct,
        reached: usedPct >= 100,
        resets_at: resetsAt,
        week_day: null,
        status: 'read',
        source: 'claude /usage',
        observed_at: nowIso,
        note: null,
      });
      continue;
    }

    const weekAll = line.match(/^Current week \(all models\):\s*(\d+(?:\.\d+)?)%\s*used/i);
    if (weekAll) {
      const usedPct = Number(weekAll[1]);
      const dayMatch = line.match(/day\s+(\d+)\s+of\s+7/i);
      const resetsAt = parseClaudeReset(line, nowIso);
      const day = dayMatch ? Number(dayMatch[1]) : NaN;
      const weekDay = dayMatch ? (day >= 1 && day <= 7 ? day : null) : computeWeekDay(resetsAt, nowIso);
      entries.push({
        at: nowIso,
        pool: 'Claude',
        sub_pool: null,
        window: 'week',
        used_pct: usedPct,
        reached: usedPct >= 100,
        resets_at: resetsAt,
        week_day: weekDay,
        status: 'read',
        source: 'claude /usage',
        observed_at: nowIso,
        note: null,
      });
      continue;
    }

    const weekFable = line.match(/^Current week \(Fable\):\s*(\d+(?:\.\d+)?)%\s*used/i);
    if (weekFable) {
      const usedPct = Number(weekFable[1]);
      const resetsAt = parseClaudeReset(line, nowIso);
      entries.push({
        at: nowIso,
        pool: 'Claude',
        sub_pool: null,
        window: 'week-fable',
        used_pct: usedPct,
        reached: usedPct >= 100,
        resets_at: resetsAt,
        week_day: null,
        status: 'read',
        source: 'claude /usage',
        observed_at: nowIso,
        note: null,
      });
    }
  }

  if (!entries.length) {
    return [unknownEntry('Claude', 'claude /usage', nowIso, 'could not parse claude /usage output')];
  }
  return entries;
}

export async function readClaude(nowIso: string, exec: ExecFn = defaultExec): Promise<LogEntry[]> {
  try {
    const { stdout, stderr } = await exec('claude', ['-p', '/usage'], { timeout: EXEC_TIMEOUT_MS, cwd: tmpdir() });
    const text = stdout.trim() ? stdout : stderr;
    return parseClaudeUsage(text, nowIso);
  } catch (e) {
    const msg = (e as Error).message?.split('\n')[0] || 'command failed';
    return [unknownEntry('Claude', 'claude /usage', nowIso, `claude -p "/usage" failed: ${msg}`)];
  }
}

export function parseAgyUsage(text: string, nowIso: string): LogEntry[] {
  const entries: LogEntry[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    if (!rawLine.trim()) continue;
    const cols = rawLine.split('\t');
    if (cols.length < 3) continue;
    const subPool = cols[0].trim();
    const limitLabel = cols[1].trim();
    const pctMatch = cols[2].trim().match(/^(\d+(?:\.\d+)?)%$/);
    if (!subPool || !pctMatch) continue;

    let window: Window | null = null;
    if (/^Weekly Limit Remaining$/i.test(limitLabel)) window = 'week';
    else if (/^Five Hour Limit Remaining$/i.test(limitLabel)) window = '5h';
    if (!window) continue;

    const remaining = Number(pctMatch[1]);
    if (!Number.isFinite(remaining) || remaining < 0 || remaining > 100) continue;
    const usedPct = Math.round((100 - remaining) * 100) / 100;
    const rawReset = (cols[3] ?? '').trim();
    const resetsAt = rawReset && !Number.isNaN(Date.parse(rawReset)) ? new Date(rawReset).toISOString() : null;

    entries.push({
      at: nowIso,
      pool: 'Antigravity',
      sub_pool: subPool,
      window,
      used_pct: usedPct,
      reached: usedPct >= 100,
      resets_at: resetsAt,
      week_day: window === 'week' ? computeWeekDay(resetsAt, nowIso) : null,
      status: 'read',
      source: 'agy /usage',
      observed_at: nowIso,
      note: null,
    });
  }

  if (!entries.length) {
    return [unknownEntry('Antigravity', 'agy /usage', nowIso, 'could not parse agy /usage output')];
  }
  return entries;
}

export async function readAgy(nowIso: string, exec: ExecFn = defaultExec): Promise<LogEntry[]> {
  try {
    const { stdout, stderr } = await exec('agy', ['-p', '/usage'], { timeout: EXEC_TIMEOUT_MS, cwd: tmpdir() });
    const text = stdout.trim() ? stdout : stderr;
    return parseAgyUsage(text, nowIso);
  } catch (e) {
    const msg = (e as Error).message?.split('\n')[0] || 'command failed';
    return [unknownEntry('Antigravity', 'agy /usage', nowIso, `agy -p "/usage" failed: ${msg}`)];
  }
}

type CodexLimitSlot = { used_percent?: number; window_minutes?: number; resets_at?: number };
type CodexRateLimits = {
  primary?: CodexLimitSlot | null;
  secondary?: CodexLimitSlot | null;
  rate_limit_reached_type?: string | null;
};

export function parseCodexRollout(text: string, nowIso: string): LogEntry[] {
  const lines = text.split(/\r?\n/);
  let found: { rl: CodexRateLimits; timestamp: string; stamped: boolean } | null = null;

  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.includes('"rate_limits"')) continue;
    try {
      const obj = JSON.parse(line);
      const rl: CodexRateLimits | undefined = obj?.payload?.rate_limits ?? obj?.rate_limits;
      if (rl && typeof rl === 'object' && (rl.primary || rl.secondary)) {
        const stamped = typeof obj?.timestamp === 'string' && !Number.isNaN(Date.parse(obj.timestamp));
        found = { rl, timestamp: stamped ? obj.timestamp : nowIso, stamped };
        break;
      }
    } catch {
      continue;
    }
  }

  if (!found) {
    return [unknownEntry('Codex', 'codex rollout', nowIso, 'no rate_limits entry found')];
  }

  const { rl, timestamp, stamped } = found;
  const reachedFlag = rl.rate_limit_reached_type !== null && rl.rate_limit_reached_type !== undefined;
  const entries: LogEntry[] = [];

  for (const slot of [rl.primary, rl.secondary]) {
    if (!slot || typeof slot.used_percent !== 'number' || !Number.isFinite(slot.used_percent)) continue;
    let window: Window | null = null;
    if (slot.window_minutes === 300) window = '5h';
    else if (slot.window_minutes === 10080) window = 'week';
    if (!window) continue;

    const resetsAt = typeof slot.resets_at === 'number' && Number.isFinite(slot.resets_at)
      ? new Date(slot.resets_at * 1000).toISOString()
      : null;

    entries.push({
      at: nowIso,
      pool: 'Codex',
      sub_pool: null,
      window,
      used_pct: slot.used_percent,
      reached: reachedFlag || slot.used_percent >= 100,
      resets_at: resetsAt,
      week_day: window === 'week' ? computeWeekDay(resetsAt, nowIso) : null,
      status: 'read',
      source: 'codex rollout',
      observed_at: timestamp,
      note: stamped ? null : 'rollout line has no timestamp; observed_at is the capture time',
    });
  }

  if (!entries.length) {
    return [unknownEntry('Codex', 'codex rollout', nowIso, 'rate_limits had no usable 5h or week window')];
  }
  return entries;
}

export function findNewestCodexRollout(
  nowIso: string,
  sessionsRoot = join(homedir(), '.codex', 'sessions'),
  maxDays = 14,
): string | null {
  const now = new Date(nowIso);
  for (let d = 0; d < maxDays; d++) {
    const dt = new Date(now.getTime() - d * DAY_MS);
    const yyyy = String(dt.getUTCFullYear());
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    const dir = join(sessionsRoot, yyyy, mm, dd);
    if (!existsSync(dir)) continue;

    let names: string[];
    try { names = readdirSync(dir); } catch { continue; }
    const files = names
      .filter(f => f.startsWith('rollout-') && f.endsWith('.jsonl'))
      .map(f => {
        const full = join(dir, f);
        let mtime = 0;
        try { mtime = statSync(full).mtimeMs; } catch { /* ignore */ }
        return { full, mtime };
      })
      .sort((a, b) => b.mtime - a.mtime || b.full.localeCompare(a.full));

    for (const file of files) {
      try {
        const content = readFileSync(file.full, 'utf8');
        if (parseCodexRollout(content, nowIso).some(e => e.status === 'read')) return file.full;
      } catch {
        continue;
      }
    }
  }
  return null;
}

export function readCodex(
  nowIso: string,
  sessionsRoot = join(homedir(), '.codex', 'sessions'),
): LogEntry[] {
  const file = findNewestCodexRollout(nowIso, sessionsRoot);
  if (!file) {
    return [unknownEntry('Codex', 'codex rollout', nowIso, 'no rollout file with rate_limits in last 14 days')];
  }
  try {
    return parseCodexRollout(readFileSync(file, 'utf8'), nowIso);
  } catch (e) {
    const msg = (e as Error).message?.split('\n')[0] || 'read failed';
    return [unknownEntry('Codex', 'codex rollout', nowIso, `failed reading rollout: ${msg}`)];
  }
}

export function readGrok(nowIso: string, grokPct?: number | null): LogEntry[] {
  if (typeof grokPct === 'number' && Number.isFinite(grokPct) && grokPct >= 0 && grokPct <= 100) {
    return [{
      at: nowIso,
      pool: 'Grok Build',
      sub_pool: null,
      window: 'week',
      used_pct: grokPct,
      reached: grokPct >= 100,
      resets_at: null,
      week_day: null,
      status: 'read',
      source: 'manual',
      observed_at: nowIso,
      note: null,
    }];
  }
  return [unknownEntry('Grok Build', 'grok usage', nowIso, 'CLI cannot report plan usage; pass --grok PCT')];
}

export function buildSnapshot(entries: LogEntry[]): Snapshot {
  const agents: Snapshot['agents'] = {};
  for (const e of entries) {
    if (e.status !== 'read' || e.used_pct === null) continue;
    // usage.ts parseSnapshot recognizes 'Cursor' (not bare 'Grok Build'), and routing.ts normalizeProvider maps 'Cursor' -> 'Grok Build'.
    const agentName = e.pool === 'Grok Build' ? 'Cursor' : e.pool;
    const slot = agents[agentName] ?? { limits: [], observedAt: e.observed_at };
    const sourceLabel = [e.source, e.sub_pool, e.window].filter(Boolean).join(' · ');
    const limit: Limit = {
      kind: 'quota',
      usedPct: e.used_pct,
      reached: e.reached,
      ...(e.resets_at ? { resetAt: e.resets_at } : {}),
      source: sourceLabel,
    };
    slot.limits!.push(limit);
    if (!slot.observedAt || e.observed_at > slot.observedAt) slot.observedAt = e.observed_at;
    agents[agentName] = slot;
  }
  return { agents };
}

export async function captureUsage(opts: {
  nowIso?: string;
  grokPct?: number | null;
  exec?: ExecFn;
  codexSessionsRoot?: string;
} = {}): Promise<{ entries: LogEntry[]; snapshot: Snapshot }> {
  const nowIso = opts.nowIso ?? new Date().toISOString();
  const [claude, agy] = await Promise.all([
    readClaude(nowIso, opts.exec),
    readAgy(nowIso, opts.exec),
  ]);
  const codex = readCodex(nowIso, opts.codexSessionsRoot);
  const grok = readGrok(nowIso, opts.grokPct);
  const entries = [...claude, ...codex, ...agy, ...grok];
  return { entries, snapshot: buildSnapshot(entries) };
}

export function writeCapture(stateDir: string, entries: LogEntry[], snapshot: Snapshot) {
  mkdirSync(stateDir, { recursive: true });
  const logPath = join(stateDir, 'usage-log.jsonl');
  const snapshotPath = join(stateDir, 'usage-snapshot.json');
  appendFileSync(logPath, entries.map(e => JSON.stringify(e)).join('\n') + '\n', 'utf8');
  writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
  return { logPath, snapshotPath };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  const usage = (msg?: string): never => {
    if (msg) console.error(msg);
    console.error('usage: usage-capture.ts [--state DIR] [--grok PCT] [--dry-run]');
    process.exit(2);
  };
  const flag = (name: string) => {
    const i = argv.indexOf(name);
    if (i < 0) return undefined;
    const v = argv[i + 1];
    if (!v || v.startsWith('--')) usage(`${name} needs a value`);
    return v;
  };
  const stateDir = resolve(flag('--state') ?? join(process.cwd(), '.state'));
  const dryRun = argv.includes('--dry-run');
  const grokRaw = flag('--grok');
  let grokPct: number | null = null;
  if (grokRaw !== undefined) {
    const n = /^\d+(\.\d+)?$/.test(grokRaw.trim()) ? Number(grokRaw) : NaN;
    if (!Number.isFinite(n) || n < 0 || n > 100) usage(`--grok must be a number 0..100, got "${grokRaw}"`);
    grokPct = n;
  }

  const { entries, snapshot } = await captureUsage({ grokPct });
  if (dryRun) {
    console.log(JSON.stringify({ dryRun: true, entries, snapshot }, null, 2));
  } else {
    const paths = writeCapture(stateDir, entries, snapshot);
    console.log(JSON.stringify({ ...paths, entries: entries.length, agents: Object.keys(snapshot.agents) }, null, 2));
  }
}
