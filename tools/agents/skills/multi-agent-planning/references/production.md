# Production plans

Use [Anthropic’s evaluation principles](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents) to grade outcomes. The harness defaults below are local policy. A pass means the candidate met the checks in all three isolated trials (pass^3). It does not estimate the probability that three independent agents can build it.

## Before work

1. Inspect project instructions, current status, worktrees, recent commits, relevant code and conventions, runner manifests, CI, security scans and existing failures. Record the base SHA, runtime versions, observed facts and gaps. No file changes to the product while planning. Mark unrun checks honestly.
2. Write separate `## In-Scope`, `## Out-of-Scope` and `## Assumptions`. Record reversible choices with undo. Convert each user outcome and forbidden behavior to a REQ-n or NOT-n and a corresponding EVAL-n in the standard pipe tables. Each section must be nonempty. Use one physical row per ID, outer pipes and no embedded pipes. Give every requirement a deterministic assertion or a binary rubric with counterexamples. Escalate vague or contradictory goals immediately. Do not pass placeholder scope or invented data through lint. For an offline dry-run explicitly label any model fixture. Rediscover providers, model omissions and quota before a real dispatch.
3. Write `## Isolation` with an exact clean-base check, branch and worktree creation or host isolation, independent fixture allocation, external side effects and rollback verification. Name schema and API impact even when absent. Protect existing work. Never reset someone else's checkout. Specify exact restoration commands for owned changes, use backups, and preserve failed work. Do not grant authority through the plan.
4. Use the existing slice format and model routing. A quick fix still needs a named independent model reviewer, even when a cheap routing row recommends CI. Add `evaluation: production-v1` to the front matter. One objective per slice. Slice 1 is the tracer. Every later slice depends on an earlier wave. Quote each dependency as `slice 1` or `slice 1, slice 2`. Include `Covers`, files, outcome, test paths, and all fields below for each slice. A multi-slice plan ends with a combined integration check covering every capability and regression in the final candidate. The last wave must contain an integration slice that depends transitively on every package and lists every requirement in Covers.
5. Resolve commands in the target checkout. Require type, lint, build, security, unit, integration, end-to-end and state checks as applicable. Name missing or inapplicable checks with a reason and compensating proof. Require a baseline and zero failures, omissions, unexpected skips or retries in regression. Promote passing new checks into the default suite and name the CI path proving discovery. Compare exact baseline names and counts as part of the regression command. The engine rejects incomplete Node TAP totals including skips. Other runners need an equivalent fail-closed assertion. Never count pass-on-retry as a clean pass.

## Package fields

Use these exact keys with task-specific content. Each command runs from the plan repository root via Bash with pipefail. Require both exit zero and the specified exact trimmed output line. Use project runners with meaningful assertions. Never let a green print, skipped suite or mocked dependency replace the outcome. A suite wrapper must propagate failures and check counts. No backticks inside commands. The example commands illustrate an interface, not commands available in every repo.

```markdown
- Blast radius: parser and public validation errors, no storage writes
- Rollback: restore the owned parser from the worktree backup, rerun parser regression and compare the saved digest
- Tests: tests/parser.test.ts, tests/parser.integration.test.ts
- Reset: `npm run fixtures:isolated` => empty fixture verified
- Capability: `npm run test:parser` => valid and invalid cases passed
- Idempotency: `npm run test:parse-twice` => identical result and no writes
- Regression: `npm run test:baseline` => zero failed or skipped
- Readiness: `npm run release:check` => release checks passed
- Quality: Public result type stays compatible with existing consumers
- Edges: Empty and maximum-length inputs have explicit assertions
- Errors: Invalid encodings return a typed error without partial results
- Simplicity: No unrelated runtime dependency or duplicate parser
- Observability: Error code is visible without logging the payload
- Documentation: Examples and exported types describe the observed response
- Promotion: tests/parser.test.ts is discovered by npm test in checks.yml
- Verify: `ae verify plans/parser.md 1`
```

Replace parser.md and 1 with the actual basename and slice number. `ae` abbreviates `node --experimental-strip-types <skills>/autonomous-engineering/scripts/ae.ts`. Keep the literal `ae verify plans/<slug>.md N` inside the Verify field. Put the resolved Node command only in the Isolation section. Verify is an engine directive. Never launch it as a nested shell check. Reviewing the commands and their scripts for safe effects is mandatory. The guard is not a sandbox.

## Portable execution protocol

Include these rules directly in each plan. A worker reads its slice, the global sections, dependency evidence and authority limits. Put the expanded paths, base revision, environment, baseline command and every grader in the handoff or the accessible plan. Before handoff ensure the worker can actually read the plan in its worktree. If it cannot, include the frozen contract in the task. Only the authorized Claude lead writes the engine journal. Another model can execute a worker package and return evidence without that role. If the engine or reviewer is unavailable, report incomplete verification. Never fabricate a receipt.

- Validate the plan with `node --experimental-strip-types <skills>/multi-agent-planning/scripts/check-plan.ts plans/<slug>.md`, build the page and check freshness. Resolve warnings before execution. The validator requires both sibling skills. It checks contract structure and control rules. The reviewer must also reject hollow commands, vacuous assertions, incomplete test discovery, vague criteria and ungrounded claims. It reads new plans only. Capture the baseline first. Author capability tests and demonstrate the expected failure or negative control before implementation. Freeze criteria. Tests check final state, not a particular edit or tool sequence.
- Run only authorized work. Use disjoint worktrees and dependency-ready commits. Each task writes isolated fixtures under EVAL_TRIAL_DIR. Reset must also prove application, database and browser state is clean. The engine provides fresh EVAL_TRIAL_DIR and TMPDIR per trial plus EVAL_TRIAL (1–3). It does not recreate external services. Keep TMPDIR outside the repository. Set `--timeout` for the aggregate run when 600 seconds cannot cover all three trials. A stage over 16,777,216 output characters aborts without a usable transcript. Halt and escalate the evidence gap. Use synthetic data, no secrets. Do not share mutable caches across trials.
- Before verify and review, bring the candidate into the plan checkout, account for all files and exclude only engine bookkeeping. No untracked files or temporary artifacts. Track intended new files in the isolated index when authorized. No commit required. Freeze edits during review and verification. Readiness must check build, security, docs, types, observability and cleanup, including project-specific ignored outputs.
- Use subagent-budget before delegating. With no cross-provider tool, use an independently authorized session from another family. In T3 use delegate_task with a different provider and model family, a fresh session and read-only brief. Check the actual diff, final state, logs, negative controls and all six rubric rows. PASS needs a concrete evidence pointer for each criterion. A single FAIL rejects. A timeout, missing evidence or self-review cannot approve. Use council or sol-loop only when explicitly requested, within the same retry budget.
- Lead runs `ae verify PLAN N` first, on the finished candidate. All five checks must pass in order for three clean trials; the slice becomes CHECKED. Never send a candidate that fails them to a reviewer. An unstable result is inconclusive.
- Then the lead records `ae review PLAN N --by REVIEWER_TASK --note JSON` on the CHECKED candidate; approval gives VERIFIED, and a file change after the check is refused. JSON has exactly Quality, Edges, Errors, Simplicity, Observability, Documentation as keys. Each value starts with PASS and a space followed by evidence. Record any failure with `--reject --note REASON`: the slice returns to READY, and a third rejection stops the loop and escalates to the user. Review identity and evidence are attestations. Confirm them against actual delegate output. Re-check and re-review after any candidate change. Keep the redacted transcript path, candidate, review evidence and exit status. Preserve the log outside Git before temporary storage expires. The review binds the candidate across the whole repository. Recovery compares owned files so that later disjoint work can proceed. Recheck the combined candidate before final delivery. Never rely on the journal tail alone.
- On failure read the entire redacted transcript, grader and expected state. Record actual versus expected, cause and fix. Separate implementation, environment, ambiguous requirement and incorrect grader. Fix only an evidenced, reversible implementation or setup defect. Re-run every check from clean state, then get a fresh review. Three total attempts per package including the first, counting work failure, rejected review or failed verification. No extra fallback or reset on delegation. An interruption resumes the same attempt. Never silently change a test, criterion or baseline.

## Circuit breakers

Copy the stop conditions and report format under `## Circuit breakers`. Halt affected work and its dependents. Ask a human on conflicting business logic, ambiguous outcomes, any grader/spec mismatch, exhausted attempts, destructive or irreversible operations, production data migration, credential or secret changes, billing or auth policy changes, or missing authority. Respect stricter project rules. Do not proceed on silence. Use the existing BLOCKED.md convention, with the following redacted fields.

```text
Package / requirement / candidate / attempt:
Stop reason and failure class:
Expected / observed / impact:
Grader, exit, full transcript and review references:
Changes, side effects, rollback performed and remaining risk:
Blocked dependencies / safe work left:
One decision requested / recommendation / resume check:
```

## Definition of Done

Include a machine-checkable `## Definition of Done`. Require verified true for every slice, current candidate evidence, three successful complete trials, full regression coverage and promoted capabilities. Include the exact checks for no temporary or untracked files, docs, types, errors, observability, security and final combined state. Require drift-check before handoff. A human acceptance or missing receipt cannot substitute. Reference file-pr only on authorized filing and babysit-pr with watch_pull_request when monitoring is authorized. Never infer authority to publish, commit, push, merge or deploy.
