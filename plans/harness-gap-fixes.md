---
kind: plan
title: Harness gap fixes (verify before review, triage, circuit breakers, telemetry, context caps)
status: active
updated: 2026-12-15
planner: multi-agent-planning
mode: standard
evaluation: production-v1
---

Goal: close five architectural gaps in the harness engine, routing and context controls, on branch `harness/gap-fixes-2026-12-15`, with no publish, install, push or merge.
Owner: Claude lead (opus/high) · Reviewer: Codex (gpt-6.3-astra/high) · Base: origin/main ae9ce9d

## Loop
Build one slice, run `ae verify` (deterministic gate), then the cross-family `ae review`, then the next slice. Slice 1 changes the engine so that this order is the engine's own rule from slice 1 on.

## Goal
Deterministic checks run before any cross-family review; small tasks get a fast path; review, failover and fallback loops have hard caps with an exit to the user; run telemetry feeds the pool budget; tool output and skill metadata stay bounded.

## In-Scope
- `ae` lifecycle: AGENT_FINISHED, then `ae verify`, then CHECKED, then `ae review`, then VERIFIED.
- Caps: 2 review rejections return to Execute, 2 failover resumes; the next one escalates. FAILED and BLOCKED slices surface as `escalations` in `ae next`, with `paused` when nothing can move.
- `routing.ts assign`: an explicit escalate field when no builder qualifies; a test that strong non-panel rows get a cross-family reviewer.
- Telemetry rows in `plans/<slug>.telemetry.jsonl` from finish, fail, block, review, verify, usage and quota or rate interrupts; `routing.ts assign` reads them by default.
- `get_document` paging cap; skill description cap; skill metadata budget in `context audit`; worker summary cap.
- A triage script with fixed thresholds, and the policy line that uses it.
- Docs: `knowledge/core.md`, skill references, `docs/diagrams/agent-harness.json`.

## Out-of-Scope
- Publish, activate, install, push, merge, or any change to installed copies under `~/.agents` or `~/.claude`.
- Changing third-party skills in `~/.agents/skills`; host-side lazy loading of skill descriptions (the host decides that).
- Token counts that no tool observed; pool capacities in tokens.

## Assumptions
- A1: a new state CHECKED is clearer than reusing REVIEWED. Undo: revert slice 1; legacy journals keep REVIEWED.
- A2: "max 2" means two loops back to Execute; the third rejection or stop escalates. Undo: change MAX_REVIEW_REJECTIONS or MAX_RESUMES to 1.
- A3: telemetry lives next to the journal, not in the home folder, so tests and other repos never write to the user's home. Undo: change telemetryPath.
- A4: a Verify step with no command (manual) keeps review, then sign-off: no deterministic check exists to run first.

## Existing state
- Base: origin/main ae9ce9d, Node 24.3.0, `npm test` 1617 pass 0 fail in 2 min 25 s, `npx tsc --noEmit` exit 0 (observed 2026-12-15).
- `ae verify` refuses until `ae review` passes (`ae.ts` verify prepare). Fix budget 4 (legacy) or 3 (production); no separate review or resume cap. 3 stops on one fingerprint block the slice.
- `reviewerFor` already returns a reviewer of another provider and family for mid and strong rows; the diagram lacks the strong to reviewer edge.
- `routing.ts assign` steps effort down at 70% and 90% only with `--usage FILE`.
- Claude install sets `BASH_MAX_OUTPUT_LENGTH=8000`; verify output keeps the last 40 lines and 4000 chars; `get_document` has no cap; `~/.agents/skills` lists 85 skills, about 19k chars, in Codex and Cursor.
- Providers (T3 discovery 2026-12-15): Claude, Codex, Grok Build, Antigravity ready.
- Omitted models: Claude 10 omitted; searched astra; found none
- Omitted models: Grok Build 19 omitted; searched astra; found gpt-6.3-astra, gpt-6.2-astra, gpt-6-astra
- Codex limit: unknown. `routing.ts check`: ok, not stale (3 days).

## Requirements
| REQ-1 | When a slice with a Verify command is AGENT_FINISHED, ae review refuses it and ae verify runs first; a pass moves it to CHECKED, and only ae review moves CHECKED to VERIFIED | user |
| NOT-1 | A failed verify never reaches a reviewer: the slice returns to READY and ae review refuses any slice that is not CHECKED or, for a manual Verify step, AGENT_FINISHED | user |
| REQ-2 | When a review approves a CHECKED slice whose files or candidate changed after the check, ae review refuses and asks for ae verify again | user |
| REQ-3 | The third review rejection or the third failover stop since the last unblock stops the loop and escalates to the user | user |
| REQ-4 | When a slice is FAILED or BLOCKED, ae next lists it under escalations with the next user step, and sets paused when no slice can move | user |
| REQ-5 | routing.ts assign gives strong non-panel slices a reviewer of another provider and family, and returns escalate user when no builder qualifies | user |
| REQ-6 | ae finish, fail, block, review, verify, usage and interrupt append one telemetry row with model, effort, outcome, retries and an optional token estimate | user |
| REQ-7 | routing.ts assign reads pool usage from telemetry rows when no usage file is given, and applies the 70 and 90 percent step-down | user |
| REQ-8 | get_document returns at most a capped page with truncated and nextOffset fields | user |
| REQ-9 | Harness skill descriptions stay under a fixed cap, skills install refuses a longer one, and context audit flags skill metadata over budget | user |
| REQ-10 | A triage script returns fast or full from fixed size and risk thresholds, and the policy names which steps the fast path skips | user |

## Decisions
| ID | Decision | Status | Rollback |
|---|---|---|---|
| D1 | New state CHECKED between AGENT_FINISHED and VERIFIED | assumed (A1) | revert slice 1 |
| D2 | Caps of 2 for review rejections and failover resumes | assumed (A2) | set the constants to the old behavior |
| D3 | Telemetry file next to the journal | assumed (A3) | change telemetryPath |
| D4 | Lead builds every slice (lead row); Codex reviews | assumed | delegate a slice instead |

## Evals
| EVAL-1 | REQ-1, NOT-1, REQ-2 | ae review-order tests: order, refusal, stale check | unit | not run |
| EVAL-2 | REQ-3, REQ-4, REQ-5 | circuit breaker tests in ae and routing | unit | not run |
| EVAL-3 | REQ-6, REQ-7 | telemetry rows and assign default usage | unit | not run |
| EVAL-4 | REQ-8, REQ-9, REQ-10 | mcp paging, skill cap, context budget, triage thresholds | unit | not run |
| EVAL-5 | REQ-1, NOT-1, REQ-2, REQ-3, REQ-4, REQ-5, REQ-6, REQ-7, REQ-8, REQ-9, REQ-10 | full suite and typecheck on the combined candidate | regression | not run |

## Design
```mermaid
flowchart LR
  F[AGENT_FINISHED] -->|ae verify pass| C[CHECKED]
  F -->|ae verify fail| R[READY]
  C -->|ae review approve, same fingerprint| V[VERIFIED]
  C -->|ae review reject| R
  R -->|3rd reject or 3rd stop| X[FAILED or BLOCKED: escalate to user]
```
- Reuse: recordFailure, the options hook `interrupted`, `awaiting`, `poolUsage`, `contextAudit`, `chunks`.
- Interfaces: `CHECKED` in `STATES`; `escalations` and `paused` in `ae next`; `--tokens N` on finish, fail, block, review; telemetry row `{v,at,plan,slice,event,provider,model,effort,outcome,retries,tokens,pools}`; `routing.ts assign --telemetry FILE`; `get_document {offset,max_chars}`; `triage.ts --files N --lines N --risk LIST`.

## Isolation
- Clean base check: `git -C /Users/UmaYeruva/Code-Git-Repos/Agent-Harness-by-Uma-main status --porcelain` empty before slice 1 except this plan; branch `harness/gap-fixes-2026-12-15` from origin/main ae9ce9d.
- Engine: `node --experimental-strip-types /Users/UmaYeruva/Code-Git-Repos/Agent-Harness-by-Uma-main/tools/agents/skills/autonomous-engineering/scripts/ae.ts` (the repo copy, so slice 1's order applies to later slices).
- Fixtures: every test makes its own `mkdtemp` folder under the trial TMPDIR; no shared cache; no network; no writes to the home folder.
- New files are tracked with `git add -N` so the candidate has no untracked files. Commits only on this branch.
- Schema impact: journal gains state CHECKED and optional `tokens`; old journals load unchanged. API impact: `get_document` gains optional fields.
- Rollback: `git switch main && git branch -D harness/gap-fixes-2026-12-15` after the user decides; nothing installed.

## Circuit breakers
Halt affected work and its dependents. Ask a human on conflicting business logic, ambiguous outcomes, any grader or spec mismatch, exhausted attempts (three per slice), destructive or irreversible operations, credential or auth changes, or missing authority. Do not proceed on silence. Write BLOCKED.md with:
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
- Every slice VERIFIED by `ae verify` (three trials) and a Codex review on the current candidate.
- Full TAP suite `# fail 0` with no skips, `npm run typecheck` exit 0, no untracked files.
- Docs, core policy and diagram source describe the new flow. drift-check line in Execution state. No publish, install, push or merge.

## Model selection policy
- Rows from routing-table.json (checked 2026-12-15, not stale). `assign` gave slice 1 Claude (fable/medium) and slices 2 to 5 Antigravity, Codex and Grok Build builders.
- Deviation (D4): the lead (row `lead`, Claude opus) builds every slice. The slices share `ae.ts`, `journal.ts` and the checkout, and a production review binds the whole candidate, so parallel builders would invalidate each other's reviews. The lead already holds the engine context.
- Reviewer: Codex CLI (gpt-6.3-astra/high) through T3 delegate_task, another provider and family. Fallback: Antigravity (gemini-4-neon/high).
- Codex limit: unknown. No model is barred as tier unknown.

## Model assignment
| Slice | Goal | Agent | Model | Effort | Reviewer | Fallback |
|---|---|---|---|---|---|---|
| 1 | verify before review | Claude | opus | high | Codex CLI (gpt-6.3-astra/high) | Antigravity (gemini-4-neon/high) |
| 2 | circuit breakers | Claude | opus | high | Codex CLI (gpt-6.3-astra/high) | Antigravity (gemini-4-neon/high) |
| 3 | telemetry to budget | Claude | opus | high | Codex CLI (gpt-6.3-astra/high) | Antigravity (gemini-4-neon/high) |
| 4 | context caps and triage | Claude | opus | high | Codex CLI (gpt-6.3-astra/high) | Antigravity (gemini-4-neon/high) |
| 5 | integration and docs | Claude | opus | high | Codex CLI (gpt-6.3-astra/high) | Antigravity (gemini-4-neon/high) |
- Slice 1: engine state machine change with the most coupling; lead holds the context.
- Slice 2: edits the same engine files as slice 1.
- Slice 3: adds a hook into the same handlers and routing.ts.
- Slice 4: small, but runs in the shared checkout after slice 3 to keep one candidate.
- Slice 5: docs must match the code the lead wrote; Codex reviews the combined diff.

## Slices

### Slice 1: verify before review
- Goal: ae verify runs before ae review and moves a passing slice to CHECKED
- Covers: REQ-1, NOT-1, REQ-2
- Model: Claude (opus/high)
- Review: Codex CLI (gpt-6.3-astra/high)
- Fallback: Antigravity (gemini-4-neon/high)
- Wave: 1 sequential
- Depends on: none
- Files: tools/agents/skills/autonomous-engineering/scripts/, tests/
- Out of scope: src/, knowledge/, docs/
- Accept: tests/ae-review-order.test.ts passes and every existing ae test passes with the new order
- Verify: `ae verify plans/harness-gap-fixes.md 1`
- Blast radius: ae engine state machine and its tests; no product code outside the engine
- Rollback: git checkout the engine scripts and tests from ae9ce9d and rerun the ae tests
- Tests: tests/ae-review-order.test.ts
- Reset: `node -e "const fs=require('node:fs');console.log(fs.readdirSync(process.env.EVAL_TRIAL_DIR).length===0?'trial dir empty':'trial dir dirty')"` => trial dir empty
- Capability: `node --experimental-strip-types --test --test-reporter=tap tests/ae-review-order.test.ts` => # fail 0
- Idempotency: `node --experimental-strip-types --test --test-reporter=tap tests/ae-review-order.test.ts tests/production-planning.test.ts` => # fail 0
- Regression: `node --experimental-strip-types --test --test-reporter=tap tests/*.test.ts` => # fail 0
- Readiness: `npm run typecheck` => > tsc --noEmit
- Quality: CHECKED is one new state with explicit transitions; old journals with REVIEWED still verify
- Edges: Review CI slices go straight to VERIFIED; manual Verify steps keep review then sign-off; a stale check is refused
- Errors: ae review on AGENT_FINISHED names ae verify as the next step and writes nothing
- Simplicity: No new command; reuses recordFailure and the two-phase run
- Observability: ae next lists needsVerify and needsReview in the new order
- Documentation: SKILL.md and engine.md describe verify then review
- Promotion: tests/ae-review-order.test.ts is discovered by npm test through tests/*.test.ts
- State: VERIFIED
- Evidence: verify exit 0: ae verify plans/harness-gap-fixes.md 1 -> "3/3 clean trials passed · /var/folders/c4/zd_gcgn532105p93s62s1cvh0000gn/T/ae..." (head ae9ce9de6, files a9ab8995799a, 2026-12-16T05:27:36.647Z)

### Slice 2: circuit breakers
- Goal: review and failover loops stop at their caps and escalate to the user
- Covers: REQ-3, REQ-4, REQ-5
- Model: Claude (opus/high)
- Review: Codex CLI (gpt-6.3-astra/high)
- Fallback: Antigravity (gemini-4-neon/high)
- Wave: 2 sequential
- Depends on: slice 1
- Files: tools/agents/skills/autonomous-engineering/scripts/, tools/agents/skills/multi-agent-planning/scripts/routing.ts, tests/
- Out of scope: src/, knowledge/, docs/
- Accept: tests/ae-circuit-breakers.test.ts passes, including the routing escalate and strong reviewer cases
- Verify: `ae verify plans/harness-gap-fixes.md 2`
- Blast radius: ae review, interrupt and next outputs; routing assign output
- Rollback: git checkout the changed scripts from the slice 1 candidate and rerun the ae tests
- Tests: tests/ae-circuit-breakers.test.ts
- Reset: `node -e "const fs=require('node:fs');console.log(fs.readdirSync(process.env.EVAL_TRIAL_DIR).length===0?'trial dir empty':'trial dir dirty')"` => trial dir empty
- Capability: `node --experimental-strip-types --test --test-reporter=tap tests/ae-circuit-breakers.test.ts` => # fail 0
- Idempotency: `node --experimental-strip-types --test --test-reporter=tap tests/ae-circuit-breakers.test.ts tests/ae-options.test.ts tests/routing.test.ts` => # fail 0
- Regression: `node --experimental-strip-types --test --test-reporter=tap tests/*.test.ts` => # fail 0
- Readiness: `npm run typecheck` => > tsc --noEmit
- Quality: Caps are named constants next to FIX_BUDGET and NO_PROGRESS_STOPS
- Edges: An unblock restarts both counts; a usage handoff is not a stop
- Errors: The escalation reason names the cap and the user step
- Simplicity: Reuses FAILED and BLOCKED; no new state
- Observability: escalations in ae next and escalate in assign output
- Documentation: engine.md lists both caps
- Promotion: tests/ae-circuit-breakers.test.ts is discovered by npm test through tests/*.test.ts
- State: VERIFIED
- Evidence: verify exit 0: ae verify plans/harness-gap-fixes.md 2 -> "3/3 clean trials passed · /var/folders/c4/zd_gcgn532105p93s62s1cvh0000gn/T/ae..." (head 1edafc04a, files d7410b0a6b0f, 2026-12-16T06:45:55.929Z)

### Slice 3: telemetry to budget
- Goal: ae records run telemetry and routing assign reads it as pool usage
- Covers: REQ-6, REQ-7
- Model: Claude (opus/high)
- Review: Codex CLI (gpt-6.3-astra/high)
- Fallback: Antigravity (gemini-4-neon/high)
- Wave: 3 sequential
- Depends on: slice 2
- Files: tools/agents/skills/autonomous-engineering/scripts/, tools/agents/skills/multi-agent-planning/scripts/routing.ts, tests/
- Out of scope: src/, knowledge/, docs/
- Accept: tests/ae-telemetry.test.ts passes: rows for each event, assign steps effort down from a telemetry row
- Verify: `ae verify plans/harness-gap-fixes.md 3`
- Blast radius: one new JSONL file per plan; routing assign default input
- Rollback: delete telemetry.ts, git checkout ae.ts and routing.ts from the slice 2 candidate
- Tests: tests/ae-telemetry.test.ts
- Reset: `node -e "const fs=require('node:fs');console.log(fs.readdirSync(process.env.EVAL_TRIAL_DIR).length===0?'trial dir empty':'trial dir dirty')"` => trial dir empty
- Capability: `node --experimental-strip-types --test --test-reporter=tap tests/ae-telemetry.test.ts` => # fail 0
- Idempotency: `node --experimental-strip-types --test --test-reporter=tap tests/ae-telemetry.test.ts tests/routing.test.ts` => # fail 0
- Regression: `node --experimental-strip-types --test --test-reporter=tap tests/*.test.ts` => # fail 0
- Readiness: `npm run typecheck` => > tsc --noEmit
- Quality: One append function; rows are redacted and versioned
- Edges: No token flag gives tokens null; old rows past the freshness window are ignored
- Errors: A failed telemetry write is reported in the output, never hidden, and never blocks a state move
- Simplicity: No new dependency; the journal stays the source of truth
- Observability: Each row names plan, slice, event and outcome
- Documentation: engine.md and routing.md describe the file and the default
- Promotion: tests/ae-telemetry.test.ts is discovered by npm test through tests/*.test.ts
- State: VERIFIED
- Evidence: verify exit 0: ae verify plans/harness-gap-fixes.md 3 -> "3/3 clean trials passed · /var/folders/c4/zd_gcgn532105p93s62s1cvh0000gn/T/ae..." (head c92a344fb, files 15bf321a84d3, 2026-12-16T07:18:24.801Z)

### Slice 4: context caps and triage
- Goal: bounded documents, skill metadata and worker summaries, plus a triage script
- Covers: REQ-8, REQ-9, REQ-10
- Model: Claude (opus/high)
- Review: Codex CLI (gpt-6.3-astra/high)
- Fallback: Antigravity (gemini-4-neon/high)
- Wave: 4 sequential
- Depends on: slice 3
- Files: src/mcp.ts, src/core.ts, src/context.ts, src/skills.ts, tools/agents/skills/multi-agent-planning/scripts/triage.ts, tools/agents/skills/autonomous-engineering/scripts/ae.ts, tests/
- Out of scope: knowledge/, docs/, releases/
- Accept: tests/context-caps.test.ts and tests/triage.test.ts pass
- Verify: `ae verify plans/harness-gap-fixes.md 4`
- Blast radius: MCP get_document output, skills install refusal, context audit report, a new script
- Rollback: git checkout the changed files from the slice 3 candidate and delete triage.ts
- Tests: tests/context-caps.test.ts, tests/triage.test.ts
- Reset: `node -e "const fs=require('node:fs');console.log(fs.readdirSync(process.env.EVAL_TRIAL_DIR).length===0?'trial dir empty':'trial dir dirty')"` => trial dir empty
- Capability: `node --experimental-strip-types --test --test-reporter=tap tests/context-caps.test.ts tests/triage.test.ts` => # fail 0
- Idempotency: `node --experimental-strip-types --test --test-reporter=tap tests/context-caps.test.ts tests/triage.test.ts tests/skills.test.ts tests/context.test.ts tests/mcp.test.ts` => # fail 0
- Regression: `node --experimental-strip-types --test --test-reporter=tap tests/*.test.ts` => # fail 0
- Readiness: `npm run typecheck` => > tsc --noEmit
- Quality: Caps are named constants with one source each
- Edges: Offset past the end returns empty content; a description at the cap passes
- Errors: skills install names the skill and its length
- Simplicity: No change to third-party skills
- Observability: context audit shows used, limit and the largest skills
- Documentation: README and docs/skills.md name the caps
- Promotion: both test files are discovered by npm test through tests/*.test.ts
- State: VERIFIED
- Evidence: verify exit 0: ae verify plans/harness-gap-fixes.md 4 -> "3/3 clean trials passed · /var/folders/c4/zd_gcgn532105p93s62s1cvh0000gn/T/ae..." (head 1cf806d78, files 7c3d7f0a346b, 2026-12-16T07:50:49.264Z)

### Slice 5: integration and docs
- Goal: the combined candidate passes every check and the docs match the code
- Covers: REQ-1, NOT-1, REQ-2, REQ-3, REQ-4, REQ-5, REQ-6, REQ-7, REQ-8, REQ-9, REQ-10
- Model: Claude (opus/high)
- Review: Codex CLI (gpt-6.3-astra/high)
- Fallback: Antigravity (gemini-4-neon/high)
- Wave: 5 integration
- Depends on: slice 4
- Files: knowledge/core.md, docs/, tools/agents/skills/, README.md, tests/
- Out of scope: releases/, src/
- Accept: full suite and typecheck pass on the combined candidate; core.md and the diagram source show verify before review, triage, caps and telemetry
- Verify: `ae verify plans/harness-gap-fixes.md 5`
- Blast radius: policy text and docs; no runtime change
- Rollback: git checkout the docs from the slice 4 candidate
- Tests: tests/core.test.ts, tests/ae-skill.test.ts
- Reset: `node -e "const fs=require('node:fs');console.log(fs.readdirSync(process.env.EVAL_TRIAL_DIR).length===0?'trial dir empty':'trial dir dirty')"` => trial dir empty
- Capability: `node --experimental-strip-types --test --test-reporter=tap tests/core.test.ts tests/ae-skill.test.ts tests/ae-review-order.test.ts tests/ae-circuit-breakers.test.ts tests/ae-telemetry.test.ts tests/context-caps.test.ts tests/triage.test.ts` => # fail 0
- Idempotency: `node --experimental-strip-types --test --test-reporter=tap tests/core.test.ts tests/ae-skill.test.ts` => # fail 0
- Regression: `node --experimental-strip-types --test --test-reporter=tap tests/*.test.ts` => # fail 0
- Readiness: `npm run typecheck` => > tsc --noEmit
- Quality: Policy stays within its size tests
- Edges: Legacy REVIEWED and manual paths are documented
- Errors: Docs name the escalation step for each cap
- Simplicity: One policy line per new rule
- Observability: The diagram shows CHECKED order, caps and the telemetry edge
- Documentation: core.md, SKILL.md, engine.md, production.md, slice-format.md, routing.md, diagram JSON
- Promotion: no new test file; all files run in tests/*.test.ts
- State: VERIFIED
- Evidence: verify exit 0: ae verify plans/harness-gap-fixes.md 5 -> "3/3 clean trials passed · /var/folders/c4/zd_gcgn532105p93s62s1cvh0000gn/T/ae..." (head 5070a0b4d, files e07007f89d3c, 2026-12-16T08:36:56.982Z)

## Waves
Waves 1 to 5 run one slice each, in order. Critical path: slice 1, 2, 3, 4, 5.

## Usage
Lead on the Claude pool; one Codex review per slice through delegate_task. No numbers observed for pool quota.

## Risks
- Many existing ae tests assume review before verify: update them to the new order without dropping assertions.
- Full-suite trials take about 8 minutes per slice: run verify with `--timeout 1800`.
- Production review binds the whole candidate: no edits during review and verify.

## First action
Slice 1, Claude lead: add CHECKED, reorder verify and review, write tests/ae-review-order.test.ts.

## Model results
| Slice | Model | Effort | Result | Evidence |
|---|---|---|---|---|
| 1 | Claude (opus/high) builds; Antigravity (gemini-4-neon/high) reviews | high | VERIFIED after 1 rejection (4 findings fixed); commit 1edafc0 | slice 1 Evidence line |
| 2 | Claude (opus/high) builds; Antigravity (gemini-4-neon/high) reviews | high | VERIFIED after 1 rejection and 1 flaky verify trial; commit c92a344 | slice 2 Evidence line |
| 3 | Claude (opus/high) builds; Antigravity (gemini-4-neon/high) reviews | high | VERIFIED after 1 rejection (9 findings fixed); commit 1cf806d | slice 3 Evidence line |
| 4 | Claude (opus/high) builds; Antigravity (gemini-4-neon/high) reviews | high | VERIFIED after 1 rejection (5 triage findings fixed); commit 5070a0b | slice 4 Evidence line |
| 5 | Claude (opus/high) builds; Antigravity (gemini-4-neon/high) reviews | high | VERIFIED after 2 rejections (7 and 1 doc findings fixed); final integration review of the whole branch approved | slice 5 Evidence line |

- Reviewer change: the user asked on 2026-12-15 for Neon reviews ("Take review from Neon model"), so every slice used Antigravity (gemini-4-neon/high) in place of the planned Codex CLI (gpt-6.3-astra/high).

## Execution state
- Counts: planned 0, running 0, blocked 0, reviewed 0, verified 5, integrated 0 (`ae status`: VERIFIED 5, done true).
- Full suite 1653/1653 and `npm run typecheck` pass on the final candidate; workflow 6a ran in a throwaway folder (all blocks exit 0).
- Drift check 2026-12-16T08:47Z: finding — three slices changed files outside their `Files:` lists: slice 1 the autonomous-engineering SKILL.md and engine.md, slice 4 README.md, docs/README.md and docs/skills.md (also against its `Out of scope: docs/`), slice 5 tools/agents/bin/md-view.sh — kept: each is a doc or builder line the slice's Documentation or Accept row needs (the page builder rejected the new CHECKED state), and each passed the Neon review; no unrequested feature, dependency or configuration.
- Drift check 2026-12-16T08:49Z (second reader, Antigravity gemini-4-neon/medium): finding — the same three out-of-Files edits, plus slice 5 changed one runtime string (journal.ts:399, the rejection-cap reason now says "escalate to the user") although its Blast radius says no runtime change — kept: a wording fix the final review asked for, covered by tests/ae-circuit-breakers.test.ts; hallucination check clean against the journal, `ae status`, the commits and `tsc`; no push, merge, publish or install.
