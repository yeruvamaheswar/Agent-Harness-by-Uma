---
name: multi-agent-planning
description: Plan software work as verified slices and route each slice to an agent, model, and effort. Use for production planning, evaluation-driven plans, or when a software task needs 2 or more slices, when the user asks to route work to agents, models, or effort levels, to run parallel agents or worktrees, or for a hackathon sprint plan, or when the user names this skill. For a single fix, use quick mode when named or when production planning is requested. Plan only unless the user asks for execution.
---

# Multi-Agent Planning

Goal: a plan page where each slice has one owner, one reviewer, one check, and one state, and parallel work cannot collide.

- The caller can be Claude Code, Codex, Grok Build, or T3 Code. Do not assume that the caller is Claude.
- Output: goal, tracer bullet, vertical slices, agent, model, and effort per slice, dependency graph, safe parallel waves, independent review, verification, usage-aware allocation, and a self-contained handoff per slice.

## Production contract for every new plan

Read `references/production.md` before drafting, including quick and sprint plans. Set `evaluation: production-v1`. Keep the existing modes and slice format. The production rules supersede legacy manual acceptance, CI-only review, optional evals and the four-failure ladder. Preserve older plans unless conversion is requested.

Define outcomes, negative controls, isolated fixtures, binary review and regression checks before implementation. Copy the execution and escalation rules into each plan so a worker can use it without chat history. Validate the new plan with `node --experimental-strip-types scripts/check-plan.ts /absolute/path/to/plan.md` from this skill folder and check the page separately. A failed or missing gate blocks execution.

## References
| File (relative to this folder) | Read it when |
|---|---|
| `references/slice-format.md` | Always, before you write a slice. It is the contract: fields, lifecycle, waves, overlap, handoff note, `BLOCKED.md` |
| `references/routing.md` | Before you fill `Model:`, `Review:`, or `Fallback:`, and before you delegate |
| `references/model-tiers.md` | Before you pick a model. It holds the approved tier of each model and effort |
| `references/examples.md` | When you are not sure of the page shape for a mode |

## Precedence
- `grill-me` comes first when an essential requirement or a material design decision is open. Do not ask what the repo answers.
- `html-explainer` owns the page format and the build. Write `plans/<slug>.md`. Build it with `~/.agents/bin/md-view.sh`. Confirm that `--check` prints `fresh`.
- This skill owns the slices and the routing. Add `planner: multi-agent-planning` and `mode:` to the front matter.
- `drift-check` runs once during execution: before the final report or a handoff. Load it; do not ask the user.
- `verify` does independent product acceptance. `continue-work` resumes work in a new session. The user invokes both. Do not invoke them yourself. Tell the user when to use them.
- Until the user asks for execution, this skill overrides the core rule that runs each slice of a written plan. After that ask, the coordinator applies that rule.
- No recursion. Do not invoke this skill from inside a plan it made.
- A worker builds only the slice named in its handoff. It does not re-plan and does not start other slices or workers.

## Default: plan only
- Write the plan page. Start no worker.
- The lead may start as many read-only research children during planning as the work needs, to finish faster: probe code, check host capabilities, draft slice sections. Load `subagent-budget` first. It sets no fixed count. Each child gets the cheapest model and effort that can do its task, per `subagent-budget`. A research child never edits a file. The lead reviews every result and owns the plan, so speed does not lower quality. The lead writes the final page.
- Start workers only when the user asks for execution, answers yes to the preflight "May I start?", or the task explicitly authorizes implementation.
- Explicit authorization means that the user asks, in this conversation, to execute, run, or implement the plan or named slices. For a plain feature request, such as "add tags to notes", the one preflight batch also asks whether to start. After the answer, start the tracer. "Plan only" applies when the user asks only for a plan.
- Planning creates no branch and no worktree. Every slice stays `PLANNED`.
- In the reply, say that nothing was launched.

## Modes
Fast path first: right after intake, run `node --experimental-strip-types scripts/triage.ts --files N --lines N [--risk TAGS] [--paths P,Q]`. `path: fast` (2 files and 150 changed lines at most, no risk tag or risky path, clear requirements) skips grill-me, the preflight batch and the plan: execute, verify, one light cross-family review, ship. RED actions still ask. After the work, `--diff` re-checks the real change; a task that grew takes the full path.

Infer the mode from the request. The default is `standard`. Once this skill is active, a small single fix is `quick`, whether or not the user named the skill.

| Mode | When | Shape |
|---|---|---|
| `quick` | A small single fix | One slice, `Wave: 1 sequential`. Targeted test and review. No `parallel` wave |
| `standard` | A feature or change with 2 or more slices | Tracer, then parallel waves where files separate, then integration |
| `sprint` | A hackathon or a fixed short deadline | Smallest demoable product first. Thin end-to-end slice. Mock only what is safe, and label each mock. Choose worker count by expected time or effort saved. Timed integration checkpoints. Demo before polish |
| `deep` | Architecture, security, migrations, cross-platform work, or unclear contracts | The `standard` shape, plus one `sequential` architecture-review slice that reviews the tracer and the shared interfaces. Wave 2 holds only that slice; build slices start in wave 3. A session that did not write the design reviews it. Every build slice reaches it through `Depends on:`, directly or through another slice. Higher effort. Stronger tests and security review. Grok may be an extra critic, never the builder |

## Workflow
Understand → Design → Slice → Implement → Test → Review → Integrate → Verify. A plan-only run does the first three and routes the rest.
1. Understand. Read the repo instructions, code, conventions, test runners, CI workflows, recent Git history, and `git status`. Separate facts, assumptions, and unknowns. Write each unknown as `unknown`.
2. Design. Pick the simplest design that reuses existing patterns. Define each shared interface (route, schema, type) before any parallel wave.
3. Slice.
   - Wave 1 is the tracer bullet: one complete happy path through every layer. Every other slice reaches it through `Depends on:`. It must be `VERIFIED` (or `ACCEPTED` after a person's sign-off) first. On a plan-only turn, the tracer stays `PLANNED` and is not run.
   - Aim for about one hour of focused agent work per slice. This is a heuristic, not a rule.
   - Give each slice one observable result. Do not hide unbuilt work behind a mock. Name each mock in `Accept:` and in Risks.
   - Fill every required field in `references/slice-format.md`. Make each `Verify:` check all of its `Accept:`.
4. Route. Follow `references/routing.md`. Write the policy section first. Give exactly one reason for each assignment row.

## Parallel rules
- Load `subagent-budget` before any launch. The lead model decides how many children run at once, and `subagent-budget` sets the model and effort for each.
- Define shared interfaces before a parallel wave.
- A slice is READY when every slice in its `Depends on:` is `VERIFIED`, `ACCEPTED`, or `INTEGRATED`. Waves are labels, not gates. A slice can start once it is READY, not when its wave ends.
- Two slices that may run at once own disjoint files, as "Overlap" in `references/slice-format.md` defines. A `sequential` or `integration` slice runs alone. Width and usage limits stay.
- Run browser-heavy Verify steps one at a time. Check machine load before each new start. Width rises only after clean results.
- Use `subagent-budget` to size each swarm. There is no fixed count or target. Add a worker only when its independent result saves time or effort after coordination and integration. Never start an agent only to fill a slot.
- Keep a dependency graph. Name the critical path: the longest `Depends on:` chain.
- Give every worker the full handoff note from `references/slice-format.md`. A worker does not inherit the chat.

## Capability discovery
- Discover again at every plan start. List every provider, its status, and its model ids in Existing state. `references/routing.md` gives the method per host.
- Search for omitted models. When discovery reports any omitted models for a provider (T3 Code: `omittedModels` above 0), search for them before you route: call discovery again with `search`. Record one `- Omitted models:` line per provider in Existing state: the count, what you searched, and what you found. When discovery reports none, write `- Omitted models: none reported`. A found model with no row in `model-tiers.md` is `tier unknown`.
- Write a Codex limit line before any Codex row. When any row of `## Model assignment` names Codex, Existing state holds `- Codex limit: <observed limit and reset time>` above that table. When the host shows no Codex limit, write `- Codex limit: unknown`. Never invent a number.
- Run `node --experimental-strip-types scripts/routing.ts check` (in this skill's folder) at plan start, including scheduled runs. Use the same `refresh-models` process for manual and automated ranking changes. When it prints `STALE`, or discovery lists a model that is not in "Known models", run the `refresh-models` skill before you route. Record the check result in Existing state.
- Route from the routing table in `references/model-tiers.md` (source: `references/routing-table.json`). Give each slice a task row; the row's primary is the start and the size is the floor. No provider is a default. A model with no row in "Tiers" is `tier unknown`.
- Spread each wave across providers: run `routing.ts assign` with the wave's slices and the providers that are down (failed probe, or quota at `prepare` or worse). It returns the least-loaded available provider from each row's wave and a reviewer from another provider. Add `--usage SNAPSHOT.json` when you have pool usage, so busy pools run lower effort and idle pools go first. The lead can choose another eligible model and effort from the approved task row without asking. Record the reason and select the reviewer from the chain for the actual builder.
- Never invent model IDs, quotas, usage, costs, or tiers. Grok Build models come from the pstack rule through `routing.ts` (D6 lifted 2026-12-13); write the ref `assign` gives. Keep the assigned Sol or Astra model and effort in `Codex CLI (model-id/effort)`. Record discovery results in Existing state, not in `Model:`.
- A subscription price is not API credit. Do not assume unlimited concurrency. Use no separately billed API without the user's authorization.

## Execution (only when authorized)
1. Validate the plan: build the page, fix its `warn:` lines, confirm `--check` prints `fresh`.
2. For a feature, confirm that `## Requirements`, `## Decisions`, and `## Evals` exist. Start no worker before they do.
3. List the approvals under "Waiting on you" that neither the plan nor the ledger (`ae decisions --active`) already records, and ask for them in one batch. Do not re-ask a recorded approval.
4. Run `git status` and `git worktree list`. Stop when unrelated user work is at risk.
5. Delegate the tracer to its `Model:` worker. The coordinator does not build it. Run independent ready slices as parallel children without asking when they own disjoint files and each beats start-up cost; give each the lightest fitting model in `references/model-tiers.md`.
6. The lead runs the aggregate gate first (`ae verify`: three clean trials). A pass gives `CHECKED`; a failing candidate never goes to a reviewer.
7. The independent reviewer reads the `CHECKED` candidate's diff and grades every rubric row. Only the lead records that review. Set `VERIFIED` only when the approval moves the `CHECKED` candidate to verified true. The worker's report is not evidence. Update the slice's row in `## Model results` with the model and effort that ran, the outcome, and the `Evidence:` pointer.
8. Start a slice only when all its `Depends on:` slices are `VERIFIED`, or `ACCEPTED` after a person's sign-off on a manual check. Track each worker in the Worker tracking table. Run `drift-check` once, before the final report or a handoff.
9. Integrate under an owner who did not build the combined slices. Run the final checks. Record real evidence.

Worktrees (none during planning):
- Give each concurrent coding worker its own worktree. A worktree starts from the last commit, so it does not contain uncommitted work.
- Create a dependent slice's worktree only from a commit that contains its `VERIFIED` or `ACCEPTED` dependencies. When the user has not approved that commit, run dependent slices one at a time in the shared checkout after the coordinator applies the VERIFIED dependency diff to it (`git apply`, no commit), or ask the user.

Delegation:
- Delegate as "Delegation per host" in `references/routing.md` says.
- Launch or print a slice only when its base contains its `VERIFIED` or `ACCEPTED` dependencies: a worktree from a commit that holds them, or the shared checkout. Without that commit, the coordinator first applies each `VERIFIED` dependency diff to the shared checkout (`git apply`, no commit), then releases one slice at a time there, and says which handoffs are withheld.
- Without delegation, print only the handoffs released by that rule. Say plainly that nothing was launched.
- Never claim that a written prompt launched an agent.
- No auto-merge, push, or deploy.

## Lifecycle and blocked work
- States, the forward path, the attempt budget, and `BLOCKED.md` are in `references/slice-format.md`.
- A blocker does not start the fallback. When a worker writes its blocked file, set its slice to `BLOCKED` and ask the user. Exception: a provider error in the host; see "Provider error" in `references/routing.md`.
- `AGENT_FINISHED` is never `VERIFIED`. `VERIFIED` needs an `Evidence:` pointer to observed output.
- The run gets one `Drift check` line in `## Execution state` before the final report or a handoff (`drift-check` skill).
- No builder reviews, approves, or merges its own work.

## Escalation after a failed check
1. Inspect the full redacted transcript and compare the expected outcome with actual state before retrying. Classify the failure.
   - Implementation: three total attempts per production slice, including the first. Stop and escalate at the cap.
   - Specification or grader mismatch: halt, preserve evidence, and ask the user. Never loosen a grader to turn a failure green.
   - Environment: fix the setup, or write the blocked file.
2. Escalate effort or model only with a stated reason.
3. Keep the good work. Never restart the project.

## Human check
- Before a project-level merge or release, give the user exact smoke-test steps as a `user` task item.
- Never claim that a human check happened.

## Output: the plan page
After the front matter, the `Label: value` lines, and `## Loop`, write these sections in this order.

| | Section | Content |
|---|---|---|
| A | `## Goal`, `## In-Scope`, `## Out-of-Scope`, `## Assumptions` | Observable outcome, boundaries, tracer, assumptions with rollback |
| B | `## Existing state` | Facts, assumptions, unknowns. Mark each host capability observed or assumed |
| | `## Requirements`, `## Decisions`, `## Evals` | Required in all modes, in the `html-explainer` format |
| C | `## Design` | The design, shared interfaces, reused patterns. Mermaid for 3 or more parts; `tldraw-explain` when the user asks to see the architecture |
| | `## Isolation`, `## Circuit breakers`, `## Definition of Done` | Include the portable execution protocol in `references/production.md` |
| D | `## Model selection policy` | How models were picked: the size rubric, the tier source and date, the cheapest-fit rule, the omitted-model search, the Codex limit, and every model barred as `tier unknown`. Required |
| E | `## Model assignment` | `\| Slice \| Goal \| Agent \| Model \| Effort \| Reviewer \| Fallback \|`, then exactly one `- Slice N: reason` bullet per row |
| F | `## Slices` | One `### Slice N: name` per slice, with the fields of `references/slice-format.md` |
| G | `## Waves` | Waves, dependency graph, critical path. Mermaid allowed |
| H | `## Usage` | Allocation from observed host data. No invented numbers |
| I | `## Risks` | Each risk with its mitigation |
| J | `## First action` | The exact next slice and its owner |
| K | `## Model results` | `\| Slice \| Model \| Effort \| Result \| Evidence \|`, one row per slice. Plan-only: `not run` and `none`. After execution: the model and effort that ran, the outcome (`VERIFIED`, `FAILED`, escalated), and an `Evidence:` pointer. Required |
| L | `## Execution state` | Counts: planned, running, blocked, reviewed, verified, integrated. The Worker tracking table only when execution is authorized |

Reply with the page path and a short summary, as `html-explainer` says. Do not paste the whole plan into chat.
