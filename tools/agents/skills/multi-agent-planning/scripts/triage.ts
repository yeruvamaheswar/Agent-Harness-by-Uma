// Fast-path triage, right after prompt intake: is this task small and low-risk enough to skip the preflight batch
// (grill-me, RED asks that do not apply) and the plan file, and go straight to Execute -> Verify -> light review -> Ship?
// Usage: node --experimental-strip-types triage.ts --files N --lines N [--risk a,b] [--paths p,q] [--unclear]
//        node --experimental-strip-types triage.ts --diff [--risk a,b]   (after the work: re-check the real diff)
// Pure rules and a JSON answer. It never edits a file and never asks for authority: a RED action still needs the user.
import { execFileSync, spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const FAST_MAX_FILES = 2;
export const FAST_MAX_LINES = 150;
export const RISKS = ['schema', 'migration', 'auth', 'security', 'secrets', 'policy', 'deps', 'deploy', 'production-data', 'public-api', 'deletion', 'money'] as const;
export type Risk = typeof RISKS[number];
// binary: files whose line count git cannot give (numstat "-"), so their size is unknown and never counts as small.
export type TriageInput = { files: number; lines: number; risks?: string[]; paths?: string[]; unclear?: boolean; binary?: number };
export type Triage = {
  path: 'fast' | 'full'; reasons: string[]; risks: Risk[];
  thresholds: { maxFiles: number; maxLines: number; risks: readonly Risk[] };
  skip: string[]; steps: string[];
};

// Risk read from file paths, so a "small" change to a migration or the policy never takes the fast path.
const PATH_RISKS: [RegExp, Risk][] = [
  [/(^|\/)migrations?\//i, 'migration'], [/\.sql$/i, 'schema'], [/(^|\/)schemas?[^/]*/i, 'schema'],
  [/(^|\/)(auth|login|session|oauth|crypto)[^/]*/i, 'auth'], [/(^|\/)\.env(\.|$)|\.(pem|key)$/i, 'secrets'],
  [/(^|\/)(knowledge\/core\.md|CLAUDE\.md|AGENTS\.md|GEMINI\.md|controls\/)/, 'policy'], [/(^|\/)\.github\/workflows\//, 'deploy'],
  [/(^|\/)(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|requirements[^/]*\.txt|go\.(mod|sum)|Cargo\.(toml|lock))$/, 'deps'],
  [/(^|\/)(render\.yaml|vercel\.json|Dockerfile|fly\.toml|netlify\.toml)$/, 'deploy'],
];
export const pathRisks = (paths: string[]): Risk[] => [...new Set(paths.flatMap(p => PATH_RISKS.filter(([re]) => re.test(p)).map(([, r]) => r)))];

const FAST_STEPS = ['execute', 'verify: the deterministic checks (tests, typecheck, lint) must pass first', 'light review: one pass by another model family on the passing diff', 'ship: RED actions (commit to the default branch, push, merge, deploy) still ask the user'];
const FULL_STEPS = ['preflight batch (grill-me when a requirement is open; one batch of RED asks)', 'plans/<slug>.md with slices (multi-agent-planning)', 'execute', 'verify', 'cross-family review', 'ship'];

export function triage(input: TriageInput): Triage {
  const unknown = (input.risks ?? []).filter(r => !(RISKS as readonly string[]).includes(r));
  if (unknown.length) throw new Error(`unknown risk ${unknown.join(', ')}; use ${RISKS.join(', ')}`);
  for (const [k, v] of [['files', input.files], ['lines', input.lines]] as const) if (!Number.isInteger(v) || v < 0) throw new Error(`--${k} must be a whole number, 0 or more`);
  const risks = [...new Set([...(input.risks ?? []) as Risk[], ...pathRisks(input.paths ?? [])])];
  const reasons: string[] = [];
  if (input.files > FAST_MAX_FILES) reasons.push(`${input.files} files > ${FAST_MAX_FILES}`);
  if (input.lines > FAST_MAX_LINES) reasons.push(`${input.lines} changed lines > ${FAST_MAX_LINES}`);
  if (input.binary) reasons.push(`${input.binary} binary file(s): size unknown`);
  if (risks.length) reasons.push(`risk: ${risks.join(', ')}`);
  if (input.unclear) reasons.push('a requirement is open: grill-me first');
  const fast = !reasons.length;
  return {
    path: fast ? 'fast' : 'full', reasons: fast ? [`${input.files} file(s), ${input.lines} line(s), no risk tag, requirements clear`] : reasons, risks,
    thresholds: { maxFiles: FAST_MAX_FILES, maxLines: FAST_MAX_LINES, risks: RISKS },
    skip: fast ? ['grill-me', 'preflight batch', 'plans/<slug>.md and slicing'] : [], steps: fast ? FAST_STEPS : FULL_STEPS,
  };
}

// The real diff against HEAD, untracked files included: the fast path is re-checked after the work, and a task that
// grew past the thresholds stops and takes the full path. --no-renames and -z give every path exactly as it is, old
// and new, so a rename cannot hide a risky path; a deleted file adds the deletion risk.
export function diffInput(root: string): TriageInput {
  const z = (...a: string[]) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).split('\0').filter(Boolean);
  let lines = 0, binary = 0;
  const count = (stat: string) => {
    const [a, d] = stat.split('\t');
    if (a === '-' || d === '-') binary++; else lines += Number(a) + Number(d);
  };
  const tracked = z('diff', '--no-renames', '--numstat', '-z', 'HEAD').map(rec => { const [a, d, ...rest] = rec.split('\t'); count(`${a}\t${d}`); return rest.join('\t'); });
  const deleted = z('diff', '--no-renames', '--name-only', '--diff-filter=D', '-z', 'HEAD');
  const untracked = z('ls-files', '-z', '--others', '--exclude-standard');
  for (const f of untracked) {
    // `git diff --no-index` exits 1 when the files differ, which is always the case here; 2 or more is an error
    const r = spawnSync('git', ['-C', root, 'diff', '--no-index', '--numstat', '--', '/dev/null', f], { encoding: 'utf8' });
    if (r.error || r.status === null || r.status > 1) throw new Error(`git diff --no-index failed for ${f}: ${r.error?.message ?? r.stderr.trim()}`);
    count(r.stdout);
  }
  return { files: tracked.length + untracked.length, lines, paths: [...tracked, ...untracked], ...(deleted.length ? { risks: ['deletion'] } : {}), ...(binary ? { binary } : {}) };
}

const VALUE_FLAGS = ['--files', '--lines', '--risk', '--paths'], BOOL_FLAGS = ['--diff', '--unclear'];
// Strict flags: an unknown or misspelled flag, or a flag with no value, is an error, never a silent fast path.
export function parseCli(argv: string[]): { values: Record<string, string>; bools: Set<string> } {
  const values: Record<string, string> = {}, bools = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (BOOL_FLAGS.includes(a)) { bools.add(a); continue; }
    if (!VALUE_FLAGS.includes(a)) throw new Error(`unknown flag ${a}; use ${[...VALUE_FLAGS, ...BOOL_FLAGS].join(', ')}`);
    const v = argv[++i];
    if (v === undefined || v.trim() === '' || v.startsWith('--')) throw new Error(`${a} needs a value`);
    values[a] = v;
  }
  if (bools.has('--diff') && ['--files', '--lines', '--paths'].some(f => f in values)) throw new Error('use --diff or --files/--lines/--paths, not both');
  if (!bools.has('--diff') && !('--files' in values && '--lines' in values)) throw new Error('--files and --lines are required (or use --diff)');
  return { values, bools };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values, bools } = parseCli(process.argv.slice(2));
    const list = (n: string) => values[n]?.split(',').map(x => x.trim()).filter(Boolean);
    const base: TriageInput = bools.has('--diff') ? diffInput(process.cwd())
      : { files: Number(values['--files']), lines: Number(values['--lines']), paths: list('--paths') };
    console.log(JSON.stringify(triage({ ...base, risks: [...(base.risks ?? []), ...(list('--risk') ?? [])], unclear: bools.has('--unclear') }), null, 2));
  } catch (e) {
    console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  }
}
