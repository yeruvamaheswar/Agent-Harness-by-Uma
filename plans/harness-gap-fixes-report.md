---
kind: report
title: Harness gap fixes: final report
status: done
updated: 2026-12-16
---

Summary: all five gaps are fixed on branch `harness/gap-fixes-2026-12-15` (5 commits on base ae9ce9d: 1edafc0, c92a344, 1cf806d, 5070a0b, cae36a2). Every slice is VERIFIED by the engine and approved by a Neon cross-family review. Nothing was pushed, merged, published or installed.

## Result
- 5 of 5 slices VERIFIED (`ae status`: VERIFIED 5, done true).
- Full suite 1653/1653 pass (the base had 1617). `npm run typecheck` passes. Each slice passed 3 clean verify trials.
- Final cross-family review: Antigravity (gemini-4-neon/high) approved the whole branch with all six rubric rows PASS and no findings.
- Reviewer: Neon, per your instruction, in place of the planned Codex CLI (gpt-6.3-astra/high).

## Gap audit: what existed and what changed
| Gap | Already there | Changed on this branch |
|---|---|---|
| 1. Verify before review | `ae verify` ran the slice command under the guard, but only after `ae review` (`ae.ts:732`), so a reviewer could read a failing diff | New CHECKED state. `ae verify` runs first (3 trials) and gives CHECKED; `ae review` refuses an unchecked slice and a slice whose files changed after the check; approval gives VERIFIED. Manual and `Review: CI` paths kept |
| 2. Fast-path triage | GREEN/AMBER/RED classes and a `quick` plan mode; no size or risk thresholds | `multi-agent-planning/scripts/triage.ts`: fast path at 2 files and 150 changed lines at most, no risk tag (schema, migration, auth, security, secrets, policy, deps, deploy, production-data, public-api, deletion, money) or risky path, clear requirements. Fast skips grill-me, preflight and the plan file. `--diff` re-checks the real change. One core.md line |
| 3. Circuit breakers | Fix budget of 4 failures; 3 no-progress stops block; refusal blocks; strong slices already got a cross-family reviewer (`reviewerFor`) | Third review rejection sets FAILED; third stop since the last unblock sets BLOCKED (`resume-cap`). Every FAILED or BLOCKED result carries `escalate` to the user. `ae next` reports `escalations` and `paused`. A spent fallback ladder returns `escalate: "user"`. Diagram now shows strong → reviewer |
| 4. Telemetry → budget | Journal held model, effort and outcome; the 70%/90% step-down ran only with a hand-passed `--usage` | `ae` appends one row per finish, fail, block, review, verify, interrupt and usage snapshot to `plans/<slug>.telemetry.jsonl` (model, `--tokens` estimate or null, retries, outcome, observed pools). `routing.ts assign` reads those rows by default and merges them with `--usage` |
| 5. Context bloat | Claude bash output capped at 8000; verify output cut to 40 lines; `context audit` measured skill text | `get_document` pages (6,000 chars default, 20,000 max). `skills install` refuses a description over 600 chars; `context audit` reports a 12,000-char skill metadata budget, the largest skills and over-cap descriptions. `ae finish` keeps 1,000 chars of a worker summary. Subagent isolation was already in place (fresh `delegate_task` sessions, handoff notes) |

## Slices
| Slice | Commit | Review history |
|---|---|---|
| 1. Verify before review | 1edafc0 | 1 rejection (4 findings fixed), then approved |
| 2. Circuit breakers | c92a344 | 1 rejection (4 findings fixed), 1 flaky verify trial not reproduced in 5 runs, then approved |
| 3. Telemetry → budget | 1cf806d | 1 rejection (9 findings fixed), then approved |
| 4. Context caps and triage | 5070a0b | 1 rejection (5 triage findings fixed), then approved |
| 5. Integration and docs | cae36a2 | 2 rejections (7 and 1 doc findings fixed), then approved |

## Decisions I made (reversible)
- core.md is at its 7,000-byte cap (test). To fit three new rules I tightened wording in five lines without dropping a rule; Neon confirmed nothing was lost. Undo: `git checkout ae9ce9d -- knowledge/core.md`.
- Fast-path thresholds live only in `triage.ts`; core.md points to it. Undo: edit `FAST_MAX_FILES` and `FAST_MAX_LINES`.
- Drift: slices 1, 4 and 5 touched doc or builder files outside their `Files:` lists (recorded in the plan). Kept, because each doc had to match the code.

## Waiting on you
1. Approve a push and a pull request (or a merge) of `harness/gap-fixes-2026-12-15`.
2. Approve the release and install steps below.

## Commands after your approval
```bash
cd ~/Code-Git-Repos/Agent-Harness-by-Uma-main
git push -u origin harness/gap-fixes-2026-12-15        # then open and merge the PR
git checkout main && git pull
npm run harness -- preview                              # prints DIGEST for the new policy
npm run harness -- publish 1.8.0 --approve-sha DIGEST --bootstrap   # also re-installs every installed platform, repo and the md-view.sh builder
npm run harness -- skills install multi-agent-planning autonomous-engineering --replace
npm run harness -- status && npm run harness -- skills verify
```
- 1.8.0 is my pick (new features; the newest release is 1.7.0). Any unused version works.
- `publish` now updates the installed page builder (backup in `.state/backups/plan-builder/`), so the "bad State: CHECKED" warning ends there; no manual copy.
- Then confirm a fresh session loads the new policy (core rule: setup is incomplete until it does).

## Pre-PR follow-ups (2026-12-16)
- Telemetry window: readings already expired (at `resetAt`, or after 5 hours without one). Two holes are now closed: a `resetAt` counts for at most 7 days, and a row dated in the future is skipped instead of winning forever. Test: `tests/ae-telemetry.test.ts`.
- Installer sync: `syncInstalls` (run by `publish`, `activate`, `rollback`) now updates an installed `~/.agents/bin/md-view.sh` and its template from `tools/agents/bin/`, after a backup to `.state/backups/plan-builder/`. It never writes through a symlink. Tests: `tests/sync.test.ts`.
- Core headroom: `knowledge/core.md` went from 7,000 to 6,687 bytes (Neon review restored two weakened lines). Redundant wording merged; "Lead with the result", dropped in slice 5, is back as "result first". The sign-up and email asks moved into the RED list.
- Triage counts diff lines (`git diff --numstat` added plus deleted), not file size. Test: one edit in a 500-line file counts as 2 lines.

## Drift check
- Lead and a second reader (Antigravity gemini-4-neon/medium) both ran it; lines are in `plans/harness-gap-fixes.md` under Execution state.
- Finding, kept: slices 1, 4 and 5 edited doc or builder files outside their `Files:` lists, and slice 5 changed one runtime string (`journal.ts:399`). Each made a doc match the code and passed review.
- Hallucination check: clean. No push, merge, publish or install.
