---
name: refresh-models
description: Refresh the model routing table from live discovery and current benchmarks, show the proposed diff, and apply it only after the user approves. Use when the user says refresh models, update routing, or check for new models; when `routing.ts check` prints STALE; or when discovery lists a model that is not in "Known models".
---

# Refresh models

Goal: the routing table (`multi-agent-planning/references/routing-table.json`) matches the models the user can run today, with a dated source for every change. Nothing changes without the user's approval.

## Required evidence for manual and scheduled refreshes

Use this process for every matrix decision, including an automation, a new release and a stale-table alert. A scheduled run without approval leaves a proposal and keeps the last approved table and verification date. Never substitute a shorter scheduled checklist.

- Recheck every active model and challenger on the same dated scale, per effort and in its actual tool. Separate repository Q&A, implementation, terminal work, UI, factual reliability, clarity and delegation. Record wall time, context, benchmark versions, fallback behavior and missing results. API prices do not measure subscription consumption. A benchmark above high cannot justify a lower-effort claim.
- Ask the user's Grok research bot for the AI watch list. Check original posts, dates, conflicting reports and sponsorships. If unavailable, record the gap and use accessible primary sources. Keep anecdotes separate from measurements.
- Compare representative local work using first-pass acceptance, scope creep, rework, time and observed quota. Trial uncertain roles on bounded work before promotion. Give Astra, Fable, Opus and Neon the same evidence and objections for independent review. Choose effort by task, record the actual models, disagreements and missing replies. Silence never counts as approval.
- Simulate a representative mix with all four subscription pools, busy pools and each pool down. Use `routing.ts assign` and `routing.ts balance`. Check reviewer independence and native-first order. Prefer the lowest capable effort. At high switch models. Do not exceed high on any route or create work to hit a share.
- Audit contradictions in core policy, planner, subagent budget, engine, pstack, replacement pool, evaluation cases, docs and relevant scheduled prompts. Include necessary instruction changes in the same proposal. Preserve locked choices, unrelated settings and the release boundary.

## Steps
1. Check. From the harness repo (`Agent-Harness-by-Uma-main`), on a new branch, run:
   `node --experimental-strip-types tools/agents/skills/multi-agent-planning/scripts/routing.ts check`
   Record `days_since_verified`, `stale`, and `pending_models`.
2. Discover. Call `orchestrator_capabilities` (and `search` for omitted models). Probe each CLI with a one-line read-only prompt: `codex exec --skip-git-repo-check -s read-only "Reply with exactly: ok" < /dev/null`, `agy -p "/usage"`, `cursor-agent --list-models`. A provider that does not answer is `down`, not routable: say so; never route to it silently.
3. Look up benchmarks for each new or changed model: the Artificial Analysis Intelligence Index per effort, Arena WebDev for UI work, and the context window. Read the pages themselves; write each number with its URL and date. A number you cannot read is `not shown`. Never estimate.
4. Propose. Copy `routing-table.json` to a scratch file and edit only the copy: new models go to `pending_models` with a proposed tier; a row changes only when a model is a better fit or frees a busier pool. Keep a fallback from another provider, a cross-provider reviewer, and no provider at half the primaries. Bump `last_verified` and `sources`.
5. Diff. Run `routing.ts diff <scratch file>`. Send the user each changed row with its old value, new value, and one-line reason, plus each proposed tier. Ask once; recommend an answer for each item. A line marked `! LOCKED (...)` (diff exits 3) changes a row the user locked: name the lock in the question and keep the row unless the user approves that change by name. Stop here until the user answers.
6. Apply after approval only. Copy the approved file over `routing-table.json`. Add approved tiers to "Tiers" and "Known models" in `model-tiers.md`. Mirror `replacement_pool` into `DEFAULT_POLICY.pool` in `autonomous-engineering/scripts/usage.ts` if it changed. Run `routing.ts render --write` (it rewrites the generated blocks in `model-tiers.md` and `routing.md`), then update the approved instructions and evaluation cases together. Run `routing.ts check`, `npm test` and `npm run typecheck`. Follow repository commit permissions. A missing review, stale generated block or failing check must be reported.
7. Report: old vs new rows, files changed, test result. Release and install follow the harness release steps and need the user's go.

## Rules
- Subscription quota only: no paid API or paid connector for lookups.
- Grok Build slots follow the pstack rule (D6 lifted 2026-12-13): do not hand-edit them; run `routing.ts pstack --write`. A new Grok Build model routes only after T3 lists it and it is added to the Grok Build `models` in the JSON. Codex runs only through `codex exec` (1.7.0). A model reachable only through a barred route can get a tier but no route.
- Staleness threshold: `stale_after_days` in the JSON (21 days). The planner runs `routing.ts check` at every plan start and calls this skill when it prints `STALE`.
