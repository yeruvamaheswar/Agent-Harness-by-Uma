# Routing

Read this before you fill `Model:`, `Review:`, and `Fallback:`. The tables are preferences, not entitlements. Host discovery decides what is available.

## Portfolio
These are the user's subscriptions.

| Agent | Plan | Use for | Not for |
|---|---|---|---|
| Claude | $100/mo | Lead architect. Deep reasoning. Complex cross-module work. API and database contracts. Security and migration review. Hard debugging. Final critical review | Mechanical edits |
| Codex | $20/mo | Main volume worker. Implementation from a clear spec. Bug fixes. Unit and integration tests. Repo-scoped changes. CI fixes. Through `codex exec` only (1.7.0); no T3 Codex threads | Open design questions |
| Grok Build | $30/mo | Hands-on editing. Frontend and UI. Refactors. Quick fixes. Component integration. Bounded merge conflicts. Integration under a separate integration owner. Grok Build may own backend slices too | Integrating slices it built |
| Grok | $30/mo, optional | Research before or beside planning. Alternatives. Assumption challenge. Optional critic in `Review:` | Building a slice. `Model:` or `Fallback:` |
| Antigravity | $20/mo, routable | By tier from `model-tiers.md`: cheap and mid work such as fact-finding, mechanical edits, docs, and code from a clear spec. A higher tier only when `model-tiers.md` lists the model there | Slices whose model has no row in `model-tiers.md` (`tier unknown`) |

- Default active stack: Claude, Codex, Grok Build, and Antigravity, $170/mo. With Grok: $200/mo.
- These are subscription prices. They are not API credit and not a quota.
- No provider and no model is a default. The size of the work picks the model.
- Do not uninstall Antigravity. Do not edit its config.

## Pools and start cost
The user pays for subscriptions, not for API use. Route by pool quota, never by API price.

| Pool | Plan | Agents in it |
|---|---|---|
| Claude | $100/mo | Claude |
| Grok Build | $30/mo | Grok Build, including Gemini models in Grok Build |
| ChatGPT | $20/mo | Codex, through T3 or `codex exec` |
| Google AI Pro | $20/mo | Antigravity (`agy`) |

- Put the work in the pool with the most free quota that has a capable model. The Claude pool is the largest. The ChatGPT pool is the smallest.
- An API price in `model-tiers.md` is a tier hint only. It is not the cost of a slice.
- Start cost: a Codex child started through T3 sends about 345k to 372k more input tokens in its first request than the same task through `codex exec` (about 28k). Count this cost against the ChatGPT pool for every T3 Codex child.
- gpt-6.2-sol and gpt-6.2-astra exist only through T3. Plain `codex exec` on the ChatGPT account rejects them. The CLI has gpt-6.1-sol.
- Codex route (R-D3, changed in 1.7.0): Codex runs only through `codex exec`. Start no T3 Codex child. Send a mid Codex review through `codex exec` with gpt-6.1-sol. Write it as `Codex CLI (gpt-6.1-sol/low)` or `Codex CLI (gpt-6.1-sol/medium)`; high and above are strong efforts. The engine hands this route to the lead; it never starts it. D8 (the gpt-6.2 ladder) is suspended while Codex runs only through `codex exec`.2-sol/max fails.
- Codex probe first (1.7.0): before any Codex work, run `codex exec --skip-git-repo-check -s read-only "Reply with exactly: ok" < /dev/null`. No answer: route to Neon or Claude now. Do not start a T3 Codex child to test the limit. Do not schedule a resume on a reset time that no probe confirmed. Evidence: 77 of 278 Codex runs failed, most on the ChatGPT usage limit (T3 state, audit 2026-12-10).
- Second-family reviewer (R-D4): the default is Neon via Antigravity, for example `Antigravity (gemini-4-neon/low)` for a mid slice. Neon via Grok Build is the overflow when the Google pool is low or Antigravity fails.
- Grok Build lists Gemini 4 Neon, Carbon, Hydrogen, and Argon with the option `reasoning_effort` (discovery 2026-12-05). For Neon via Grok Build, name the model and effort: `Grok Build (gemini-4-neon/effort)`. This is an exception to Grok Build `auto`. Argon has no row in `model-tiers.md`: it is `tier unknown`.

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
- When a slice's `Review:` is Grok, write the stand-in reviewer in Risks, for example Claude (opus/high, fresh session).
- Grok research happens before or beside planning. Record it in Existing state, not as a building slice.

## Size the slice, then pick the model
Size each slice. Then pick the cheapest model and effort in `model-tiers.md` at or above that size, from any routable provider.

Take the start from the "Routing table (release 1.7.0)" in `model-tiers.md`. The size is the floor.

| Size | Work |
|---|---|
| cheap | Fact-finding, probes, mechanical edits, docs without judgment |
| mid | Code from a clear spec with tests, multi-file docs, routine debugging |
| strong | Open design, security-critical design or auth changes, migrations, cross-platform contracts, hard debugging |

- The rubric is a judgment, not a rule. Size a slice up only when the work needs it. Say why.
- The routing table gives a start by task type. For example, architecture and hard bugs start at `Claude (opus/medium)`; fable/medium needs a written reason.
- Within a tier, prefer the lowest effort and a provider with free capacity. Write the cost as `unknown` when no host reports it.
- Grok Build does hands-on UI edits and refactors at `Grok Build (Auto)`. Grok Build does not use the tiers.
- Independent critical review: a strong-tier model in a fresh session, never the builder's session.
- Optional extra critique: `Grok (default)`, in `Review:` only.
- Claude rungs are in `model-tiers.md` and in the `html-explainer` skill. Start from the routing table. Then use the lowest rung at or above the size.

## Only Grok Build stays auto
- Write `Grok Build (Auto)` in `Model:`, `Review:`, and `Fallback:`. Do not override the Grok Build model. This is the user's decision. One exception: Neon via Grok Build as the overflow reviewer is `Grok Build (gemini-4-neon/effort)` (see "Pools and start cost").
- In T3 Code, `auto` for Grok Build means the model id `default` (Auto).
- Codex names its model and effort: `Codex (model-id/effort)`, for example `Codex (gpt-6.1-terra/low)`. The lint warns on `Codex (auto)`. Old plans that say `Codex (auto)` still parse and dispatch with no model override.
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
- For a critical slice, prefer a different model family.
- `CI` may review a mechanical slice.
- The reviewer's tier is at or above the slice size. Prefer another model family.
- The default second-family reviewer is Neon via Antigravity. Neon via Grok Build is the overflow. See "Pools and start cost".
- When Codex is unavailable, the fallback reviewer for a strong slice is `Antigravity (gemini-4-neon/medium)`. Never use a mid-tier reviewer on a strong slice.
- A Claude-built cross-layer tracer is reviewed by `Claude (opus/high, fresh session)`, not by Codex.
- The reviewer reads the actual diff and runs `Verify:`. A summary is not a diff.
- The reviewer never weakens a test or a requirement to make a slice pass.
- The reviewer reports findings. The builder fixes them.

## Fallback and escalation
- `Fallback:` is the new owner after the escalation step fails.
- A rerun of the same agent at a higher effort, or for Claude on the next model up, is the escalation step. Do not write it in `Fallback:`.
- Before you raise effort or model, check that the slice can verify its own work: a test, a build, or a script.
- `Review:` and `Fallback:` name different agents or sessions.
- When the fallback takes over, the reviewer is a session that did not apply the fix.
- The fallback of an `integration` slice did not build the combined slices. When every other agent built one of them, the fallback is a new session of the integrator at the same rung, for example `Claude (sonnet/medium, fresh session)`.

| Builder | Escalation step | Typical `Fallback:` |
|---|---|---|
| Codex (model-id/effort) | Suspended in 1.7.0: Codex runs only through `codex exec` with gpt-6.1-sol, so raise its effort, then move to Claude. Old text: raise effort one level within the efforts the host advertises. Never use `ultra`. gpt-6.2-sol climbs low, medium, high, xhigh, max (D8). Go to gpt-6.2-astra/medium only after gpt-6.2-sol/max fails, or when no other strong model is free; state the reason. Astra then climbs to max; past gpt-6.2-astra/max, go to `Fallback:`. Other Codex models climb to `xhigh`, then go to `Fallback:` | A model in another family at or above the slice size, or Claude at the rung the risk needs |
| Antigravity (model-id/effort) | The same model at the next `thought_level` that the host lists. With no step left, go to `Fallback:` | A model in another family at or above the slice size |
| Grok Build (Auto) | Grok Build rerun with the failing output and the review findings | Codex (model-id/effort), or Claude at the rung the risk needs |
| Claude (rung) | Raise effort one level, up to `high`. Past `high`, go to the next model up at `medium`: haiku/high to sonnet/medium, sonnet/high to opus/medium, opus/high to fable/medium. Past fable/high, go to `Fallback:` | A model at or above the slice size from another provider, or a new Claude session when the slice needs Claude judgment |

### Attempt budget
- Three attempts per slice. First, one bounded fix by the builder. Second, the escalation step. Third, the `Fallback:` owner.
- The next failure sets `FAILED`.
- Take one step per failed check. This is "rerun one level higher" in the core policy.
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
- A new thread picks its model from the "Routing table (release 1.7.0)" in `model-tiers.md`. A chat a person waits on starts at `Claude (sonnet/low)` or `Claude (sonnet/medium)`.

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
