---
name: subagent-budget
description: Decide whether parallel work saves time or effort, how many subagents help, and which model and effort fit each task. Use before delegate_task, the Agent tool, parallel research, or any child agent, and whenever the user says ultrathink, high effort, budget, quota, or session limit. Use it even when the parent is already on a strong model.
---

# Subagent budget

Load this skill before you start a child agent. Then apply the rules. Do not start the children first.

## Rule

There is no fixed cap on subagent count. Start with one agent. The lead decides whether to swarm and how many workers help. Before each optional launch, name the independent result and how it shortens delivery or reduces total work after startup, coordination, review and integration. If the benefit is unclear, keep it local. Stop adding workers when the next one no longer helps. Required independent checks still apply.

For example, six independent investigations can run together if each saves time and capacity allows. Keep a quick lookup or a chain of dependent edits with one agent. Never create work to use idle subscriptions.

Start a child only when all of these hold:
- The work is independent: it does not wait on another child's result.
- The files it edits do not overlap with any running child.
- Its dependencies are ready and verified.
- For optional work, the expected time saved or rework avoided outweighs the overhead.

Do not start a child when one agent can finish the work in a few steps, when the work is a speculative duplicate, or when the same fact is already known.

## Route by pool, not by price

The user pays for subscriptions, not for API use. The pools are Claude $100, Grok Build $30, ChatGPT $20 (Codex), and Google AI Pro $20 (Antigravity). Route each child by pool quota. Never route by API price. The full rules are in "Pools and start cost" in `multi-agent-planning/references/routing.md`.

- Use the task row first. Prefer free capacity among equally suitable candidates.
- A Codex child started through T3 costs about 345k to 372k more input tokens at start. The same task through `codex exec` sent about 28k.
- `codex exec` (codex-cli 0.177.4 or later) runs gpt-6.2-sol and gpt-6.3-astra. Older CLIs reject them.
- Reach Codex only through `codex exec` (1.7.0); start no T3 Codex child. Run Codex work and reviews through `codex exec` (Sol or Astra as assigned, including provisional Astra UI work), in the background with a log file.
- Select by task from the current matrix. Keep the four subscriptions available, respect quota, and never add work merely to fill a target.
- Take the reviewer from the generated review chain, using a different provider and family where known.
- Read quota before a fan-out: `agy -p "/usage"` for Antigravity, and the `token_count` events in the Codex session log for Codex. Label any number that is not shown `unknown`.

## Choose the cheapest capable model for each child

The lead chooses each subagent’s provider, model and lowest capable effort from the approved task row without asking the user. Treat the primary and `routing.ts assign` as recommendations. Record why a different eligible choice fits better and recheck reviewer independence. Respect explicit user choices, quota, provider rules and the high ceiling. Changing the matrix still requires approval.

- Spread work across providers by fit. Balance justified work across suitable subscriptions after deciding the count. Do not invent a task to use a provider.
- Assign the cheapest model and the lowest effort that can meet the slice goal and pass its check. Cheapest means the least usage spent for a correct result. The start comes from the routing table in `multi-agent-planning/references/model-tiers.md` (source: `routing-table.json`); the size is the floor.
- Move up one rung only after a failed check. State the reason. Do not move up on a guess that the task is hard.
- Use a small model (Haiku, or any cheap tier) only where a mistake is cheap to spot: finding files, running tests, reading logs, summarizing.
- Give a cheap-tier child a code edit only when a deterministic check (test, build, lint) catches its errors. Other code edits and judgment calls stay on the lead's model or a mid or strong child.
- Keep the lead's context lean. Cheap children do the verbose reading. The lead keeps the decisions.
- For a child, take the start from the routing table. For two or more children of one task type, run `routing.ts assign` (in `multi-agent-planning/scripts/`), with `--usage SNAPSHOT.json` when pool usage is known, so they spread across providers and spend idle pools first. Never default a child to Opus or Fable, or to any one provider.
- The size is the floor. Size the work with the rubric in the `multi-agent-planning` skill (`references/routing.md`): cheap, mid, or strong. Size it up only when you judge that the work needs it. Say why.
- Batch work (eval runs, probes, repeated reviews): run every item at the lowest routable effort first, often `low`. Take the model from the row's parallel wave, for example `Grok Build (Auto)` for searches. Then rerun only the failures one level higher.
- After a second failed attempt, move up. Say why.
- Use high only for a difficult or high-risk assignment or a justified escalation. High is a ceiling. At that ceiling switch to another capable model, even for scheduled work.
- A reviewer must be a different session from the builder. For a mid or strong child, it comes from a different provider, and a different model family where known (`reviewerFor` in `multi-agent-planning/scripts/routing.ts`).
- Fallback order when a provider fails through T3 (limit, 401, expired login): first run the same task through that provider's own CLI from the terminal (`codex exec`, `cursor-agent -p`, `grok`), in the background with a log file; then, if the CLI also fails, move to the cheapest provider and model that can meet the goal, per the rules above. Claude has no fixed rank in this choice. Do not retry the same route in a loop. A task run through a CLI still follows the same file ownership, no-commit, and independent-review rules.
- Prefer a deterministic test over another model review when a test can prove the result.
- Grok Build children take the model `routing.ts assign` gives from the pstack rule, or `auto`. Name the model and effort of every Codex and Antigravity child, from `multi-agent-planning/references/model-tiers.md`. For Antigravity, the effort option id is `thought_level`.
  - Exception: pstack panels in Cursor (arena, architect, interrogate, and the arena cross-judge pool) use the named models in `~/.cursor/rules/pstack-models.mdc`. Use named models for cross-family judging, with the same high ceiling. Prefer the task row over a fixed effort from any reviewer skill.

## What T3 does

Checked 2026-10-26 against `delegate_task` and `orchestrator_capabilities`.

- A child inherits the parent provider and model unless `target` sets them.
- Options inherit only when the child uses the same provider instance and the same model. Pass `options: []` or `options: {}` to clear them. Set `effort` (or that model's advertised effort key) on every child you start.
- Read each model's default effort from `orchestrator_capabilities` at the start of the task. Do not rely on a dated list. Do not treat "default" as cheap.
- T3 does not show remaining usage for any provider. Read it outside T3 where a command exists (see "Route by pool, not by price"). Otherwise label usage unknown. Do not invent numbers.
- Child agents differ in tools. Claude children have Supabase tools. Grok and Grok Build children have a shell and browser preview but no Supabase tools. Check before you assign a task that needs a tool.
- Parallel children share each provider's usage window. Many high-effort runs on one provider can empty it before the work is integrated.

## Before each launch

1. List the children you will start now. For each, state the task, provider, model, effort, owned files, and reviewer.
2. Check overlap: no two running children edit the same file.
3. Check balance: no provider is overloaded while a suitable one is idle.
4. On T3, set `target.model` and `target.options` on every child. Do not leave effort to inheritance. Choose the cheapest model and effort that can meet the goal.
5. On Claude Code, pass the model and effort on the Agent tool.
6. Record the expected benefit, count, models, and efforts of a fan-out in the plan or report. Do not wait for approval.

## After a failed check

Follow the attempt ladder: the first failure gets one bounded fix by the builder; the second gets the escalation step (one level up, per the escalation table in `multi-agent-planning/references/routing.md`, or the next-best provider); the third goes to the `Fallback:` owner. The next failure sets FAILED. Say why at each step. Do not raise the other children.

An interruption is not a failed attempt. A quota stop, a provider error, a host restart, or a lost session does not use the budget. Checkpoint the work and hand it to a replacement. Three interruptions in a row with no fingerprint progress set BLOCKED.

Ask the user only when no fallback is left. Report the missing fact once, with your recommended answer.
