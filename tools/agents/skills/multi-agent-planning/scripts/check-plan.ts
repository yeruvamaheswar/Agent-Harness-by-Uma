import { readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EFFORTS, parseModelRef } from '../../autonomous-engineering/scripts/dispatch.ts';
import { parsePlan } from '../../autonomous-engineering/scripts/plan.ts';
import { classifyCommand, findControls, loadControls } from '../../autonomous-engineering/scripts/guard.ts';
import { attemptLimit, trials } from '../../autonomous-engineering/scripts/production.ts';

// Read only. Never evaluate plan text or start a worker during planning.
export function checkPlan(path: string) {
  const plan = parsePlan(readFileSync(path, 'utf8'), path);
  const sources = new Set([findControls(), findControls(dirname(resolve(path)))]);
  const controls = [...sources].flatMap(source => source ? loadControls(source) : []);
  const packages = plan.slices.map(s => {
    if (!s.production) throw new Error('expected evaluation: production-v1 on every new plan');
    if (s.state !== 'PLANNED' || s.evidence !== 'none') throw new Error('new plan must have PLANNED slices without evidence');
    for (const label of [s.model, s.review, s.fallback]) {
      if (!label || label === 'none') continue;
      const { effort } = parseModelRef(label);
      if (effort && !EFFORTS.includes(effort)) throw new Error(`slice ${s.id}: high is the effort ceiling`);
    }
    for (const check of s.production.checks) {
      const verdict = classifyCommand(check.command, { controls });
      if (verdict.decision !== 'allow') throw new Error(`slice ${s.id} ${check.stage} requires authority review: ${verdict.rule}`);
    }
    return { slice: s.id, stages: s.production.checks.map(c => c.stage), review: s.review };
  });
  return { contract: 'production-v1', packages, attemptLimit, trials, execution: 'not run' };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error('usage: check-plan.ts plans/<slug>.md');
    console.log(JSON.stringify(checkPlan(resolve(process.argv[2])), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
