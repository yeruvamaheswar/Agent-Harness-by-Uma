# Routing

Read this before you fill `Model:`, `Review:`, and `Fallback:`. The routing table lives in one place: `routing-table.json`, shown in `model-tiers.md` and read by `scripts/routing.ts`. This file holds the rules around it. Host discovery decides what is available.

## Facts from the routing table
<!-- routing-facts:start -->
Generated from `routing-table.json` (release 1.7.1, last verified 2026-12-23). Do not edit this block; edit the JSON and run `routing.ts render --write`.

| Provider | Pool | Status | Route | Primary for rows | Fallback for rows | Wave lane in rows |
|---|---|---|---|---|---|---|
| Claude | Claude $100 | routable | t3 | architecture, risk, lead | search, housekeeping, analysis, diagnosis, scoped-code | search, housekeeping, docs, scoped-code, refactor, architecture, risk |
| Codex | ChatGPT $20 | routable | cli-handoff | refactor, ui | docs, architecture, risk | docs, scoped-code, refactor, ui, architecture, risk |
| Grok Build | Grok Build $30 | routable | t3 | search, housekeeping | none | search, housekeeping, scoped-code, refactor, ui, architecture, risk |
| Antigravity | Google AI Pro $20 | routable | t3 | analysis, diagnosis, docs, scoped-code | refactor, ui | search, analysis, diagnosis, docs, scoped-code, ui |
| Grok | Grok Build $30 (optional) | disabled | none | none | none | none |

- Review chains (locked: user revised matrix 2026-12-23): cheap: `CI`; mid: `Claude (opus/medium)` > `Antigravity (gemini-4-neon/medium)` > `Codex CLI (gpt-6.2-sol/medium)` > `Grok Build (Auto)`; strong: `Codex CLI (gpt-6.3-astra/high)` > `Grok Build (gpt-6.3-astra/medium)` > `Claude (opus/high)` > `Antigravity (gemini-4-neon/high)`.
- Pool budget (X1): cheap and mid slices prefer pools under 50% used; at 70% a pool runs 1 effort step lower, at 90% a pool runs 2 effort steps lower; at 100% it is down. Strong slices keep their effort.
- Risk panel (X3) (locked: user 2026-12-13): rows `risk`; skipped when a required pool is at or above 70% used.
- Balance targets (locked: user 2026-12-13): Claude 45%, Grok Build 20%, Antigravity 20%, Codex 15%.
<!-- routing-facts:end -->

## Portfolio
These are the user's subscriptions.

| Agent | Plan | Use for | Not for |
|---|---|---|---|
| Claude | $100/mo | Lead. Architecture, hard debugging, cross-module contracts. Auth, secrets, data deletion, release. One lane of each mid wave | Search, housekeeping, and docs when another pool has room |
| Codex | $20/mo | Primary for refactors and UI. Wave lane for docs and scoped coding. Fallback for architecture and risk, and the strong reviewer (gpt-6.3-astra, user high-tier pick 2026-12-13). Through `codex exec` only (1.7.0; codex-cli 0.177.4 or later), probe first. Smallest pool: one lane per wave, not the whole wave | Open design questions. Long fan-outs |
| Grok Build | $30/mo | Primary for search and housekeeping. A lane in scoped-coding, refactor, and UI waves; last in the mid review chain (user ranking 2026-12-13). Third strong lane and second strong reviewer with the pstack model (see the generated review chain), after Codex runs the same model (native first). Models come from pstack (D6 lifted 2026-12-13) | Integrating slices it built |
| Grok | $30/mo, optional | Research before or beside planning. Alternatives. Assumption challenge. Optional critic in `Review:` | Building a slice. `Model:` or `Fallback:` |
| Antigravity | $20/mo, routable | Repository analysis, read-only diagnosis, reviewed small edits and outlined drafts. UI backup. Hydrogen is not routed (user choice 2026-12-13) | Slices whose model has no row in `model-tiers.md` (`tier unknown`) |

- Default active stack: Claude, Codex, Grok Build, and Antigravity, $170/mo. With Grok: $200/mo.
- These are subscription prices. They are not API credit and not a quota.
- No provider and no model is a default. Each row of the routing table names a primary by fit, a fallback from another provider, and a parallel wave across providers. A test fails when one provider holds half or more of the primaries, or when a routable provider is neither a primary nor a fallback anywhere.
- Do not uninstall Antigravity. Do not edit its config.

## Pools and start cost
The user pays for subscriptions, not for API use. Route by pool quota, never by API price.

| Pool | Plan | Agents in it |
|---|---|---|
| Claude | $100/mo | Claude |
| Grok Build | $30/mo | Grok Build, including Gemini models in Grok Build |
| ChatGPT | $20/mo | Codex, through `codex exec` only (1.7.0) |
| Google AI Pro | $20/mo | Antigravity (`agy`) |

- Put the work in the pool with the most free quota that has a capable model. The Claude pool is the largest. The ChatGPT pool is the smallest.
- An API price in `model-tiers.md` is a tier hint only. It is not the cost of a slice.
- Start cost: a Codex child started through T3 sends about 345k to 372k more input tokens in its first request than the same task through `codex exec` (about 28k). Count this cost against the ChatGPT pool for every T3 Codex child.
- codex-cli 0.162.1 refused gpt-6.2-sol and gpt-6.3-astra on the ChatGPT account; 0.177.4 runs both (probe 2026-12-13). There is no gpt-6.3-sol.
- Codex route (R-D3, changed in 1.7.0): Codex runs only through `codex exec`. Start no T3 Codex child. Write it as `Codex CLI (gpt-6.2-sol/effort)` or, for UI trials, strong work and strong reviews, `Codex CLI (gpt-6.3-astra/effort)`. The engine hands this route to the lead; it never starts it.
- Codex probe first (1.7.0): before any Codex work, run `codex exec --skip-git-repo-check -s read-only "Reply with exactly: ok" < /dev/null`. No answer: route to Neon or Claude now. Do not start a T3 Codex child to test the limit. Do not schedule a resume on a reset time that no probe confirmed. Evidence: 77 of 278 Codex runs failed, most on the ChatGPT usage limit (T3 state, audit 2026-12-10).
- Second-family reviewer (R-D4): the reviewer is the first entry of the review chain (see "Facts from the routing table") from another provider. Neon via Grok Build is the overflow when the Google pool is low.
- Grok Build lists Gemini 4 Neon, Carbon, Hydrogen, and Argon with the option `reasoning_effort` (discovery 2026-12-05). For Neon via Grok Build, name the model and effort: `Grok Build (gemini-4-neon/effort)`. Argon has no row in `model-tiers.md`: it is `tier unknown`.

How to read quota:

| Pool | How |
|---|---|
| Google AI Pro | `agy -p "/usage"`. It shows the 5-hour and weekly limits as percent remaining |
| ChatGPT | The `token_count` events in the Codex session log of a run |
| Claude, Grok Build | Only what the host shows |

- Write any number that the host or these commands do not show as `unknown`. Never estimate it.

## Grok
- A Grok finding counts only when it is actionable: file path, line reference where available, repro or test evidence, severity, and a concrete fix.
- An opinion without evidence is not a defect.
- Record in the plan whether Grok added value.
- A plan never depends on Grok. When Grok is unavailable or excluded, the plan is complete without it.
- Grok never appears in `Model:` or `Fallback:`. It may appear only in `Review:`, as an optional critic.
- When a slice's `Review:` is Grok, write the stand-in reviewer in Risks, for example `Antigravity (gemini-4-neon/medium)`.
- Grok research happens before or beside planning. Record it in Existing state, not as a building slice.

## Size the slice, then pick the model
Size each slice and give it a task row from the routing table. The primary is the starting recommendation. The lead can choose any eligible model and effort in that task row without asking. Respect the size floor, high ceiling, explicit user choices, provider rules and quota. If the choice differs from the recommendation, record why and recheck the reviewer and fallback against the actual builder.

When a wave holds two or more slices, spread them: run `routing.ts assign "1:scoped-code,2:scoped-code,3:ui" --down <providers>`. It gives each slice the least-loaded available provider from its row's wave, and a reviewer from another provider. Pass `--down` for a provider whose probe failed or whose quota is at `prepare` or worse. Pass `--usage SNAPSHOT.json` (the engine's usage snapshot shape: `{"agents": {"Claude": {"limits": [{"kind": "quota", "usedPct": 75}]}}}`, read from each CLI's `/usage`) to apply the pool budget (X1; numbers in "Facts from the routing table"). `assign` also reads the engine's run telemetry (`plans/*.telemetry.jsonl`, one row per finish, fail, block, review, verify, interrupt and usage snapshot) by default and merges it with `--usage` (the busier reading wins), so the budget runs on observed usage. A reading counts until its `resetAt` (at most 7 days), or for 5 hours without one; a reading dated in the future is skipped, so a growing log never pins a pool. `--telemetry FILE[,FILE]` reads other files; `--telemetry none` turns it off. When no builder is left on the fallback ladder, `assign` returns `escalate: "user"`: pause and escalate to the user.

Locks (X2): a row, the review chains, the `balance` block, or the `panel` block with `locked_by` is a user choice. `routing.ts diff` marks each change to it `! LOCKED (...)` and exits 3; `refresh-models` applies such a change only after the user approves that lock by name.

Risk panel (X3): slices on rows listed in `panel.rows` get a 3-pool panel in `routing.ts assign`: two builders on different pools (the normal pick plus the row's `fallback`) and a judge from `review.chains.strong` on a third provider and model family. It spends about 2 to 3 times the quota of one slice, spread across 3 pools, and keeps strong effort unchanged. The panel is skipped (with no extra cost and the normal single-builder assignment kept) whenever any required pool is down, at or above `panel.skip_at` in `--usage`, or missing a distinct second builder or third-pool judge; unknown usage counts as available.

Balance (Idea 4): run `routing.ts balance [--log FILE] [--plan SPEC] [--today ISO]` to compare each pool's share against the `balance` targets (see "Facts from the routing table"). Without `--plan`, share comes from table primaries and the output says so. With `--log`, it reads the JSONL usage log (latest `week` line per pool, highest `sub_pool` for Antigravity, and `5h` caps in the last 7 days) and flags `UNDER` (idle pool) or `OVER` (near cap). Missing usage prints `unknown` and is never flagged on usage. It prints a `proposed:` line without editing any file.

| Size | Work |
|---|---|
| cheap | Fact-finding, probes, mechanical edits, docs without judgment |
| mid | Code from a clear spec with tests, multi-file docs, routine debugging |
| strong | Open design, security-critical design or auth changes, migrations, cross-platform contracts, hard debugging |

- The rubric is a judgment, not a rule. Size a slice up only when the work needs it. Say why.
- The routing table gives a start by task type. High is the ceiling for every named model, including pstack and retries. At high switch to another capable model or use the fallback. fable/medium needs a written reason.
- Within a tier, prefer the lowest effort and a provider with free capacity. Write the cost as `unknown` when no host reports it.
- Grok Build can take UI and refactor work in a wave. Use the pstack assignment. Named models keep their tiers.
- Cross-provider review: the reviewer of a mid or strong slice comes from a different provider than the builder, and from a different model family where both are known (`reviewerFor` in `routing.ts`). A different session of the same provider is not enough.
- Optional extra critique: `Grok (default)`, in `Review:` only.

## Grok Build models come from pstack
- Grok Build runs named models since D6 was lifted (2026-12-13). Its model comes from the pstack rule (`~/.cursor/rules/pstack-models.mdc`, set by setup-pstack): each Grok Build slot in `routing-table.json` names a pstack role, and `routing.ts` applies the rule at run time. Cap explicit pstack efforts at high before selecting a model. A strong slot takes only a strong model; when the rule offers none, it keeps the table entry. A pstack value of `auto` means `Grok Build (Auto)`. Write the ref `routing.ts assign` or the rendered table gives, such as `Grok Build (gpt-6.3-astra/high)` or `Grok Build (Auto)`.
- Native first (user 2026-12-13): a model with its own subscription (gpt-* on Codex, gemini-* on Antigravity, claude-* on Claude) runs there before the same model on Grok Build. `validateTable` refuses a list that puts the Grok Build copy first, and a pstack overlay that would do so is refused.
- Role map: search and housekeeping use `swarm workers`; scoped-code, refactor, and UI lanes use `feature, refactoring`; architecture uses `arena runners`; risk uses `interrogate reviewers`; the strong review seat uses `arena cross-judge pool`; the mid review seat uses `judgment and prose`. A panel role takes its first entry that T3 lists for Grok Build (T3 lists no Claude model there, so Claude entries are skipped).
- After every setup-pstack run, `routing.ts check` shows the slots pstack now overrides. Run `routing.ts pstack --write` on a branch to refresh the committed snapshot and the docs block. An overlay that breaks a table rule (for example a provider monopoly) is refused and the committed values stay.
- In T3 Code, `auto` for Grok Build means the model id `default` (Auto).
- Codex uses the assigned model and effort on the CLI route, for example `Codex CLI (gpt-6.2-sol/medium)`. The lint warns on `Codex (auto)`. Old plans that name a Codex model without `CLI`, or `Codex (auto)`, still parse.
- Antigravity names its model and effort: `Antigravity (model-id/effort)`, for example `Antigravity (gemini-4-neon/medium)`. The effort is the T3 option `thought_level`.
- Write discovery results, such as the T3 model id used, in Existing state and in the Worker tracking table.

## Scoring a slice
Weigh these factors for each slice:
- Task fit
- Reasoning depth
- Tools the slice needs
- Repo context already loaded
- Observable remaining usage
- Latency
- Handoff overhead
- Risk
- Need for independent verification

Rules:
- Give exactly one reason for each assignment row: one `- Slice N: reason` bullet under the `## Model assignment` table. Not two, not none.
- Write `## Model selection policy` before the table, and a `## Model results` table with one row per slice. `model-tiers.md` is the source for the policy. See "Output: the plan page" in `SKILL.md`.
- Do not switch providers only because another one is available.
- Do not spend premium effort on trivial edits.
- Use only usage that the host shows. Otherwise write `unknown`.

## Reviewer rule
- The reviewer works in a different session from the builder.
- Cross-provider rule: for a mid or strong slice, the reviewer comes from a different provider than the builder, and from a different model family where both are known. `routing.ts` picks it from the review chain of the slice size; the routing test fails when a row breaks this.
- `CI` may review a mechanical slice.
- The reviewer's tier is at or above the slice size.
- When Codex is unavailable, use the next eligible strong reviewer in the generated chain. Never use a mid-tier reviewer on a strong slice.
- Use the review chain for the actual tracer size, skipping unavailable pools.
- The reviewer reads the actual diff and runs `Verify:`. A summary is not a diff.
- The reviewer never weakens a test or a requirement to make a slice pass.
- The reviewer reports findings. The builder fixes them.

## Fallback and escalation
- `Fallback:` is the new owner after the escalation step fails.
- A rerun of the same agent at a higher effort, or on the next capable model, is the escalation step. Do not write it in `Fallback:`.
- Before you raise effort or model, check that the slice can verify its own work: a test, a build, or a script.
- `Review:` and `Fallback:` name different agents or sessions.
- When the fallback takes over, the reviewer is a session that did not apply the fix.
- The fallback of an `integration` slice did not build the combined slices. When every other agent built one of them, the fallback is a new session of the integrator at the same rung, for example `Claude (sonnet/medium, fresh session)`.

| Builder | Escalation step | Typical `Fallback:` |
|---|---|---|
| Codex CLI (model-id/effort) | Raise the effort one level, up to `high`. Switch Sol to available Astra at medium. When Astra reaches high or is unavailable, use `Fallback:`. | The row's fallback in the routing table: another provider at or above the slice size |
| Antigravity (model-id/effort) | Use the next listed effort through high. With no step left, go to `Fallback:` | A model in another family at or above the slice size |
| Grok Build (Auto) | Grok Build rerun with the failing output and the review findings | The row's fallback in the routing table, for example `Codex CLI (gpt-6.2-sol/medium)` or `Claude (opus/medium)` |
| Claude (rung) | Raise effort one level, up to `high`. Past `high`, go to the next model up at `medium`: haiku/high to sonnet/medium, sonnet/high to opus/medium, opus/high to fable/medium. Past fable/high, go to `Fallback:` | The row's fallback in the routing table: another provider at or above the slice size. A new Claude session only under the integration exception |

### Attempt budget
- Three attempts per slice. First, one bounded fix by the builder. Second, the escalation step. Third, the `Fallback:` owner.
- The next failure sets `FAILED`.
- Take one step per failed check. Switch to a capable alternative when the current model is at high.
- Keep the good work at each step.
- A blocker is not a failed check. It does not start the fallback. The coordinator sets `BLOCKED` and asks the user.
- A provider error or a usage limit is not a failed check either. See "Provider error".

### Provider error
A worker stopped because of the host or the provider: an expired login, an outage, a rate or usage limit, a full context window, or a refusal. The worker does not write `BLOCKED.md` for it. Only the Claude lead handles it, in the `autonomous-engineering` FAILOVER mode. It records an interruption, not an attempt, and the attempt budget does not move.

The lead takes the first option that applies. The numbers are the recovery options in `autonomous-engineering/references/engine.md`: 1 wait for the reset, 2 resume the same thread, 3 the same agent's CLI, 4 the same thread on another provider, 5 a new child (a fresh session of the same agent first where that helps, then `Fallback:`, then the approved pool).

| Class | Options in order | Rule |
|---|---|---|
| api, auth | 2, 3, 5 | Resume the same thread first. Then reach the same agent through its own CLI on the machine, such as `codex exec`, `cursor-agent`, or `claude -p`, before another provider |
| quota | 1, 4, 5 | Wait when the observed reset is 60 minutes or less away. The same agent's CLI shares the account limit |
| rate | 2, 4, 5 | The same agent's CLI shares the account limit |
| context | 5 | A fresh session of the same agent first |
| process, tool, unknown | 2, 5 | Resume the same thread first. Then a fresh session of the same agent (process, tool), or another agent only (unknown, which may be an account limit) |
| refusal | none | `BLOCKED`. Another provider only after the user approves a `provider-change` decision for the slice |

- Option 3: probe the CLI with a one-line read-only prompt. When it answers, run the slice's continuation packet through it in the slice's workspace, with no model override. The slice stays with its planned agent.
- When the CLI also fails, option 5 moves the slice to the `Fallback:` owner with the partial work. The slice stays `IN_PROGRESS`; mark the builder's Worker tracking row `BLOCKED` with the error, and tell the user what to fix.
- Nothing switches back by itself. A later return to the planned agent is a new handoff by the Claude lead.

## Model change and new threads
- A model change mid-thread loses the prompt cache and may drop thinking.
- Change the model only in a fresh session (a new thread or a child) that starts from a written handoff, or after `/compact` in Claude Code. Exception: option 4 in "Provider error".
- A new thread picks its model from the routing table in `model-tiers.md`. A chat a person waits on runs on the host's chat model; for a Claude chat that is `Claude (sonnet/low)` or `Claude (sonnet/medium)`.

## Delegation per host
| Host | Delegation |
|---|---|
| T3 Code | `delegate_task` with a target from `orchestrator_capabilities`. Keep each `taskId`. Use `isolation: "worktree"` only when the last local commit contains every `VERIFIED` or `ACCEPTED` dependency of the slice; uncommitted files are not copied. Otherwise apply the `VERIFIED` dependency diffs to the shared checkout first (`git apply`, no commit), then use the shared checkout, one slice at a time. Give the plan's absolute path. Before you hand a slice to another worker, `task_cancel` the old task and tell the user: a retry of the old child from the T3 UI runs in the same workspace |
| Claude Code | The Agent tool, with the slice's model. A worktree for a concurrent coding worker, under the same commit rule as T3 Code |
| Other hosts | None known. Print the released handoff notes only (see "Delegation" in `SKILL.md`) |

- When delegation to a slice's agent is unavailable, print its handoff note for the user to paste only when the slice is released by the commit rule. Say plainly that nothing was launched.
- Record the model id that the host actually used in the Worker tracking table.

## Discovery
| Host | How | Record as |
|---|---|---|
| T3 Code | Call the `orchestrator_capabilities` tool. It lists provider instances, model ids, option descriptors (such as `effort` or `reasoningEffort`), and `canRunChildTask`. Pass `search` to find a model outside the short list | observed |
| Claude Code | The model list of the Agent tool | observed |
| Codex | In T3 Code, the `codex` provider in `orchestrator_capabilities`, with each model's effort options. Else `grep -E '^model *=' ~/.codex/config.toml`. Read no other key | observed, else `unknown` |
| Grok Build | `cursor-agent --list-models`, when the command exists | observed, else `unknown` |
| Antigravity | The `antigravity` provider in `orchestrator_capabilities`. The effort is the option `thought_level`. Use only the values listed for that model | observed, else `unknown` |
| Any other host | None | the tier, `auto`, or `unverified` |

- Discover again at every plan start. Do not reuse an old list.
- Omitted models: a provider may list only a short list. T3 Code reports the rest as `omittedModels` on that provider. When any provider reports a count above 0, call `orchestrator_capabilities` again with `search` (a family or a model id) until you have looked for the omitted models. Write one `- Omitted models: <provider> <N> omitted; searched <terms>; found <ids or none>` line per such provider in `## Existing state`. When no provider reports any, write `- Omitted models: none reported`. A found model with no row in `model-tiers.md` is `tier unknown`.
- Codex limit: before any Codex row in `## Model assignment`, write `- Codex limit: <observed limit and reset time, or unknown>` in `## Existing state`. A plan with no Codex row needs no such line. The line is the user's check that Codex capacity covers the plan. Never invent a number.
- In `## Existing state`, list every provider with its status (routable, review only, or disabled), its model ids, and the date. Mark each capability as observed or assumed. Discovery results go there, not in `Model:`.
- A discovered model with no row in `model-tiers.md` is `tier unknown`. Route no build slice to it until a probe or the user sets its tier.
- A slice may launch only on a model that the current discovery lists. When it is not listed, the model is unavailable and the slice goes to `Fallback:`.
- Never invent model IDs, quotas, usage, costs, or tiers. Never guess a tier from a model name.
