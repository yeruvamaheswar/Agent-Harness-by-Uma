import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { familyOfText } from './dispatch.ts';
import { redact } from './guard.ts';
import type { Slice } from './plan.ts';

export const stages = ['Reset', 'Capability', 'Idempotency', 'Regression', 'Readiness'] as const;
export const criteria = ['Quality', 'Edges', 'Errors', 'Simplicity', 'Observability', 'Documentation'] as const;
const fields = ['Blast radius', 'Rollback', 'Tests', 'Promotion', ...criteria] as const;
export const productionFields = [...fields, ...stages];
export const trials = 3;
export const attemptLimit = 3;
export type Production = {
  scope: string;
  requirements: Record<string, string>;
  checks: { stage: typeof stages[number]; command: string; expected: string }[];
};

function requireValue(value: string | undefined, field: string): string {
  if (!value?.trim() || /^(?:TBD|TODO|unknown|none|n\/a|\.\.\.|<.*>)$/i.test(value.trim()))
    throw new Error(`production: missing or unresolved ${field}`);
  return value.trim();
}

// Only stable, grader-relevant sections enter the definition digest. Progress and evidence may change.
export function productionScope(text: string): { digest: string; ids: Set<string> } | undefined {
  const header = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(text)?.[1] ?? '';
  const markers = [...header.matchAll(/^evaluation:[ \t]*(.*)$/gm)];
  if (!markers.length && !/^- Verify:.*\bae verify |^- (?:Capability|Idempotency|Readiness): `.*` => /m.test(text)) return;
  if (markers.length !== 1 || markers[0][1].trim() !== 'production-v1' || !/^planner: multi-agent-planning\s*$/m.test(header))
    throw new Error('production: require evaluation: production-v1 and planner: multi-agent-planning');
  const sections = text.replaceAll('\r','').split(/^## /m).slice(1);
  const body = ['In-Scope','Out-of-Scope','Assumptions','Requirements','Evals','Isolation','Circuit breakers','Definition of Done'].map(name => {
    const matches = sections.filter(s => s.startsWith(name + '\n'));
    if (matches.length !== 1) throw new Error('production: need one section ' + name);
    return requireValue(matches[0].slice(name.length), name);
  });
  const ids = new Set<string>();
  for (const m of body[3].matchAll(/^\|\s*((?:REQ|NOT)-\d+)\s*\|([^|]+)\|/gm)) {
    if (ids.has(m[1])) throw new Error('production: duplicate ' + m[1]);
    requireValue(m[2], m[1]);
    ids.add(m[1]);
  }
  const covered = new Set<string>();
  const evals = new Set<string>();
  for (const m of body[4].matchAll(/^\|\s*(EVAL-\d+)\s*\|([^|]*)\|([^|]*)\|([^|]*)\|/gm)) {
    const refs = m[2].match(/(?:REQ|NOT)-\d+/g);
    if (evals.has(m[1]) || !refs?.length) throw new Error('production: invalid ' + m[1]);
    evals.add(m[1]);
    requireValue(m[3], m[1]); requireValue(m[4], m[1]);
    for (const ref of refs) {
      if (!ids.has(ref)) throw new Error('production: unknown requirement ' + ref);
      covered.add(ref);
    }
  }
  if (!ids.size || ids.size !== covered.size) throw new Error('production: every requirement needs an eval');
  // Result cells are mutable. Freeze identifiers, checks and methods.
  body[4] = body[4].replace(/^(\|[^|]+\|[^|]+\|[^|]+\|[^|]+\|).*$/gm, '$1');
  return { digest: createHash('sha256').update(JSON.stringify(body)).digest('hex'), ids };
}

export function productionSlice(s: Slice, f: Map<string,string>, path: string, scope: string): Production {
  const label = 'production: slice ' + s.id;
  const reviewer = familyOfText(s.review);
  if (s.dependsOn.length && !/^slices? \d+(?:(?:, (?:slice )?| and )\d+)*$/i.test(f.get('Depends on') ?? ''))
    throw new Error(label + ' use explicit slice numbers for dependencies');
  if (!reviewer || reviewer === 'human' || reviewer === familyOfText(s.model))
    throw new Error(label + ' requires an independent model reviewer');
  if (s.verify !== '`ae verify plans/' + basename(path) + ' ' + s.id + '`')
    throw new Error(label + ' requires the aggregate ae verify command');
  for (const key of ['Goal','Accept','Files','Covers']) requireValue(f.get(key), key);
  const requirements = Object.fromEntries(fields.map(k => [k, requireValue(f.get(k), k)]));
  const checks = stages.map(stage => {
    const m = /^`([^`]+)` => (.+)$/.exec(f.get(stage) ?? '');
    if (!m) throw new Error(label + ' needs command and expected output for ' + stage);
    const command = requireValue(m[1], stage), expected = requireValue(m[2], stage);
    if (redact(command) !== command || redact(expected) !== expected || /^(?:true|:|echo|printf)(?:\s|$)/.test(command))
      throw new Error(label + ' unsafe or vacuous ' + stage);
    return { stage, command, expected };
  });
  return { scope, requirements, checks };
}

export function checkCoverage(slices: Slice[], ids: Set<string>) {
  const covered = new Set<string>();
  const byId = new Map(slices.map(s => [s.id, s]));
  for (const slice of slices) {
    if (!slice.wave.n || (slice.id === '1' ? slice.wave.n !== 1 || slice.dependsOn.length : !slice.dependsOn.length) ||
      slice.dependsOn.some(id => (byId.get(id)?.wave.n ?? Infinity) >= slice.wave.n))
      throw new Error('production: every slice must reach the tracer through earlier waves');
    const refs = slice.covers.match(/(?:REQ|NOT)-\d+/g);
    if (!refs?.length || refs.some(id => !ids.has(id))) throw new Error('production: invalid Covers for ' + slice.id);
    for (const ref of refs) covered.add(ref);
  }
  if (covered.size !== ids.size) throw new Error('production: uncovered requirement');
  if (slices.length > 1) {
    const last = slices.reduce((a,b) => a.wave.n > b.wave.n ? a : b);
    const reached = new Set<string>();
    const visit = (s: Slice) => {
      if (reached.has(s.id)) return;
      reached.add(s.id);
      for (const d of s.dependsOn) visit(byId.get(d)!);
    };
    visit(last);
    const finalRefs = new Set(last.covers.match(/(?:REQ|NOT)-\d+/g));
    if (last.wave.kind !== 'integration' || reached.size !== slices.length || finalRefs.size !== ids.size)
      throw new Error('production: final integration must depend on all packages and cover every requirement');
  }
}

// Native Node TAP summaries can exit zero when a suite was filtered or skipped.
export function passedOutput(output: string, expected: string): boolean {
  if (/^TAP version \d+/m.test(output)) {
    const total = /^# tests (\d+)\s*$/m.exec(output)?.[1];
    const passed = /^# pass (\d+)\s*$/m.exec(output)?.[1];
    if (!Number(total) || total !== passed || /^# (?:fail|cancelled|skipped|todo) [1-9]/m.test(output)) return false;
  }
  return output.split(/\r?\n/).some(line => line.trim() === expected);
}

export function validateRubric(note: string) {
  let verdict: unknown;
  try { verdict = JSON.parse(note); } catch { throw new Error('production: rubric must be JSON'); }
  if (!verdict || typeof verdict !== 'object' || Array.isArray(verdict) || Object.keys(verdict).length !== criteria.length)
    throw new Error('production: incomplete rubric');
  for (const key of criteria) {
    const value: unknown = Object.getOwnPropertyDescriptor(verdict, key)?.value;
    if (typeof value !== 'string' || !/^PASS \S/.test(value) || /^PASS (?:FAIL|TBD|unknown|none|n\/a)\s*$/i.test(value) || /\sFAIL\s*:/u.test(value))
      throw new Error('production: rubric requires PASS plus evidence for ' + key);
  }
}
