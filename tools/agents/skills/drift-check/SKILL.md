---
name: drift-check
description: Check planned or multi-agent work for drift (work outside the slice, goal, or decisions) and hallucination (claims no tool output supports), and record the result in the plan. Use by default when work is planned with multi-agent-planning, run by autonomous-engineering, or uses parallel agents or subagents; run it after each slice reaches VERIFIED or ACCEPTED, after each finished wave, and before any handoff or final report.
---

# Drift check

Goal: every checkpoint in a plan matches the real work and the real evidence.

- Drift: work outside the slice's `Files:`, its goal, the plan's Requirements and Decisions, or the user's latest instructions.
- Hallucination: a claim that no tool output, read in this turn, supports.
- The caller can be Claude Code, Codex, Grok Build, or T3 Code.

## When
- After each slice reaches `VERIFIED` or `ACCEPTED`.
- After each finished wave.
- Before any handoff note or final report.
- At a context limit or any sign of drift.

## Drift checks
1. Run `git diff --name-only <base>..HEAD` on the slice's branch. Use the slice's base commit.
2. Check that each changed file is inside the slice's `Files:`. A file outside it is a finding.
3. Check that the work stays inside the slice's `Goal:` and `Accept:`.
4. Check the work against the plan's Requirements, Decisions, and `NOT-n` rows.
5. Check the work against the user's latest instructions. The newer user instruction wins.
6. Look for unrequested scope: features, dependencies, configuration, or cleanup that no slice names.

## Hallucination checks
Check every claim in the checkpoint against tool output that you read in this turn.
- Test counts and exit codes: from the test run output.
- Commit SHAs and branch contents: from `git log` or `git rev-parse`.
- PR, CI, and review states: from `gh` or the host's pull request tools.
- File contents: from a read of the file.
- The model and effort that ran: from the host's task status or the engine journal.
- Times: from `date -u`. Run it before you write a time. Never estimate a time.

Rules:
- A worker's report is a claim, not evidence. Confirm it yourself.
- Never claim a check that did not run. Write `not run` instead.
- A claim with no source is a finding. Correct it or mark it `unverified`.

## Result
Write one line in the plan's `## Execution state`, after the line it checks:
- `- Drift check <UTC time>: clean`
- `- Drift check <UTC time>: finding — <what> — <fix>`

On a finding:
1. Correct the false claim in the plan, or revert the out-of-scope change.
2. Run the check again and write a new result line.
3. When the lead's own context is unreliable (invented facts, lost track of state), write a handoff in Execution state and stop. A new session continues from it.

The page builder (`md-view.sh`) warns when a line dated 2026-12-06 or later marks a slice `VERIFIED` or `ACCEPTED`, or a wave done, and no later `Drift check` line exists.

## Second reader at wave end
- At the end of each wave, a second reader from another model family re-checks the wave's claims against the evidence.
- Pick the cheapest model at or above mid tier, per `multi-agent-planning` routing (`references/routing.md` and `references/model-tiers.md`).
- Give it the plan path, the wave's Execution state lines, and the commands that produce the evidence. Do not give it your conclusion.
- Its result goes in the plan as its own `Drift check` line, with its model and effort.
- Never be the only verifier of your own claims. A missing or timed-out reader is not a clean result.
