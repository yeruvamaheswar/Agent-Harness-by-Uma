# Model tiers

Read this before you fill `Model:`, `Review:`, or `Fallback:`. The routing table below is generated from `routing-table.json`, the single source of truth; `scripts/routing.ts` and the engine read that JSON. This file adds the tier of each model and effort.

The tiers rank capability. They do not rank price. Costs are API prices per task, not subscription usage.

## Rules
- Size the slice first: cheap, mid, or strong. The size rubric is in `routing.md`.
- Start from the routing table below; the size is the floor. No provider is a default: each row names the best fit for its task, and its parallel wave spreads same-type slices across providers.
- Use only a model that the live discovery lists, and only an effort that discovery advertises for it.
- Use the approved task roles for 5.6. The AA v5.1 numbers of the 5.6 and Helium rows are separate from the historical v5.0.2 scale. Confirm the actual model ID before relying on an alias.
- Historical v5.0.2 tier cut-offs on the AA index: cheap 25 or more, mid 31 or more, strong 48 or more. Below 25, the pair is not routable for build work.
- Anchors: Claude Haiku 5.5 medium is the cheap rung (25). Claude Sonnet 5.5 medium is the mid rung (31). Claude Opus 5.5 medium is the strong rung (48).
- A model that is not on AA, but passed probes P1 and P2 (see "Probes" below), is cheap only. A real slice check or a later probe can raise it.
- A discovered model with no row here is `tier unknown`. Route no build slice to it until the user sets its tier. Today these are `tier unknown`: the 3 Antigravity Orchestrators (Neon, Carbon, Argon), composer-2.5, and fable-5.
- Never guess a tier from a model name.
- Source: Artificial Analysis Intelligence Index v5.0.2, leaderboard and per-model pages read 2026-12-13 (the 2026-12-05 values below were unchanged). AA shows cost per task only at each model's top effort. Write `not shown` for other efforts. Never estimate a cost.
- Grok Build is not in "Tiers". Grok Build (underlying provider: `cursor`) runs named models since D6 was lifted (2026-12-13); the pstack rule picks them (see "Grok Build models come from pstack" in `routing.md`). A named Grok Build model takes the tier of the same model id in "Tiers". For reference, Grok 4.7 scores 31 to 35 on AA (mid).
- Grok is not in this table. Grok reviews only. The Grok provider is disabled on this host (no T3 provider, 2026-12-13), so Grok has no route while it stays disabled.

## Routing table
<!-- routing-table:start -->
Generated from `routing-table.json` (release 1.7.1, last verified 2026-12-23, stale after 21 days). Do not edit this block; edit the JSON and run `routing.ts render --write`.

| Task | Size | Primary | Fallback (other provider) | Parallel wave | Reviewer of the primary | Escalate when | Basis |
|---|---|---|---|---|---|---|---|
| Search, read logs, summarize, mechanical edit (up to 3 files) | cheap | `Grok Build (Auto)` | `Claude (sonnet/low)` | `Grok Build (Auto)`, `Claude (sonnet/low)`, `Antigravity (gemini-4-neon/low)` | CI | Check fails once, or work grows past 3 files: Fallback | Grok Build handles routine work. Use Sonnet low when needed. |
| Scheduled housekeeping | cheap | `Grok Build (Auto)` | `Claude (sonnet/low)` | `Grok Build (Auto)`, `Claude (sonnet/low)` | CI | never: skip the run | Keeps the Claude pool for heavy work |
| Repository questions and code tracing (read only) | mid | `Antigravity (gemini-4-neon/medium)` | `Claude (opus/medium)` | `Antigravity (gemini-4-neon/medium)` | `Claude (opus/medium)` | Escalate only through high, then switch models. Route complex fixes to architecture. | Neon repository Q&A. Diagnosis is a supervised trial. |
| Difficult bug investigation and performance diagnosis (read only, supply reproduction or profile) | strong | `Antigravity (gemini-4-neon/high)` | `Claude (opus/medium)` | `Antigravity (gemini-4-neon/high)` | `Codex CLI (gpt-6.3-astra/high)` | Escalate only through high, then switch models. Route complex fixes to architecture. | Neon repository Q&A. Diagnosis is a supervised trial. |
| Docs and multi-file prose from a clear outline | mid | `Antigravity (gemini-4-neon/low)` | `Codex CLI (gpt-6.2-sol/low)` | `Antigravity (gemini-4-neon/low)`, `Codex CLI (gpt-6.2-sol/low)`, `Claude (sonnet/medium)` | `Claude (opus/medium)` | Review finds a wrong fact: gemini-4-neon/medium, then Fallback | Outlined drafts only. Verify facts against sources. |
| Scoped coding and tests from a clear spec | mid | `Antigravity (gemini-4-neon/low)` | `Claude (sonnet/medium)` | `Antigravity (gemini-4-neon/low)`, `Claude (sonnet/medium)`, `Codex CLI (gpt-6.2-sol/medium)`, `Grok Build (Auto)` | `Claude (opus/medium)` | One failed check after one fix: the same model one effort up, then Fallback | Small reviewed edits only. Move complex fixes to architecture. |
| Refactors, hands-on multi-file edits, bounded merge conflicts | mid | `Codex CLI (gpt-6.2-sol/medium)` | `Antigravity (gemini-4-neon/medium)` | `Codex CLI (gpt-6.2-sol/medium)`, `Claude (sonnet/medium)`, `Grok Build (Auto)` | `Claude (opus/medium)` | Rerun with the failing output one effort up, then Fallback | Bounded changes with regression checks. |
| Visual and UI work (Impeccable skill and a browser check) | mid | `Codex CLI (gpt-6.3-astra/medium)` | `Antigravity (gemini-4-neon/medium)` | `Codex CLI (gpt-6.3-astra/medium)`, `Antigravity (gemini-4-neon/medium)`, `Grok Build (Auto)` | `Claude (opus/medium)` | Layout check fails twice: Fallback | Provisional Astra UI role. Check the actual browser at target sizes. |
| Architecture, hard bugs, cross-module contracts, complex fixes and measured performance improvements | strong | `Claude (opus/high)` | `Codex CLI (gpt-6.3-astra/medium)` | `Claude (opus/high)`, `Codex CLI (gpt-6.3-astra/medium)`, `Grok Build (gpt-6.3-astra/medium)` | `Codex CLI (gpt-6.3-astra/high)` | Two failed checks or no root cause in 30 minutes: switch model at high (Fable reserve or Fallback) | Opus 5.6 for difficult implementation. Preserve independent review. |
| Auth, secrets, data deletion, installers, public release, money | strong | `Claude (opus/high)` | `Codex CLI (gpt-6.3-astra/high)` | `Claude (opus/high)`, `Codex CLI (gpt-6.3-astra/high)`, `Grok Build (gpt-6.3-astra/medium)` | `Codex CLI (gpt-6.3-astra/high)` | A high finding: a second reviewer from a third provider; two failed checks: switch model at high (Fable reserve or Fallback) | Opus 5.6 for difficult implementation. Preserve independent review. |
| Lead of a long or many-child run | strong | `Claude (opus/medium)` | none | none | `Codex CLI (gpt-6.3-astra/high)` | Only with a written reason: fable/medium | Opus coordinates. Supervise any Neon delegation trial. |

Review rule: The reviewer is the first entry of the chain for the slice size whose provider differs from the builder's and whose model family differs where both are known. A Grok Build entry that names a model with its own subscription comes after that subscription's entry for the same model (native first). Chains: cheap: CI; mid: `Claude (opus/medium)` > `Antigravity (gemini-4-neon/medium)` > `Codex CLI (gpt-6.2-sol/medium)` > `Grok Build (Auto)`; strong: `Codex CLI (gpt-6.3-astra/high)` > `Grok Build (gpt-6.3-astra/medium)` > `Claude (opus/high)` > `Antigravity (gemini-4-neon/high)`.
<!-- routing-table:end -->

- Change the table only through the `refresh-models` skill: edit `routing-table.json`, run `routing.ts diff`, get the user's approval, then `routing.ts render --write` and `npm test`.
- `routing.ts check` prints `STALE` when `last_verified` is older than `stale_after_days`. Run `refresh-models` first, then route.

## New model check
Run this check at the first `orchestrator_capabilities` call of a thread. It compares names only, so it costs no lookup.
1. Compare each discovered model id with "Known models" below.
2. All known: continue. Do not look up benchmarks.
3. A new id: it is `tier unknown`, so route nothing to it until the user sets its tier. Run the `refresh-models` skill once, before the next delegation, so the proposed tier is ready. If the current task cannot wait, finish it with known models and refresh right after.
4. A model with no AA page stays `tier unknown` until it passes probes P1 and P2; then it is cheap only.

Known models (December 13 inventory with December 22 Claude additions and December 24 Helium and Grok Build additions):
- Codex: gpt-6.3-astra (tier approved and routed 2026-12-13 through `codex exec`), gpt-6.2-sol, gpt-6.2-astra, gpt-6.1-terra, gpt-6.1-sol, gpt-6-astra, gpt-6-sol, gpt-6-luna, gpt-5.6-luna.
- Claude: claude-opus-5-6, claude-sonnet-5-6, claude-opus-5-5, claude-sonnet-5-5, claude-haiku-5-5, claude-fable-5-2.
- Antigravity: gemini-4-neon, gemini-4-carbon, gemini-4-hydrogen (not routed: user choice 2026-12-13), gemini-helium (not routed: below Neon at every effort, 2026-12-24), claude-opus-5-5, claude-sonnet-5-5, gemini-pro-orchestrator-neon, gemini-pro-orchestrator, gemini-pro-orchestrator-argon (the 3 Orchestrators are `tier unknown`).
- Grok Build: default (auto), grok-4.7, grok-4.6, composer-2.5, claude-opus-5-6, claude-sonnet-5-6 (both not routed: the Claude subscription runs them first), gemini-helium (not routed, as on Antigravity), gemini-4-neon, gpt-6.2-sol, gpt-6.1-sol, gpt-6-sol. Routed by name only through the pstack rule: gpt-6.3-astra, gpt-6.2-sol, gemini-4-neon (T3 2026-12-13).

## Plan values
| Provider | Plan line |
|---|---|
| Claude | `Claude (sonnet/medium)`. The name is the tier: haiku, sonnet, opus, fable |
| Codex CLI | `Codex CLI (gpt-6.2-sol/effort)` or `Codex CLI (gpt-6.3-astra/effort)`. Codex runs only through `codex exec` (1.7.0): the lead runs it in the background with a log file; the engine hands it off and never starts it. Old plans that name a Codex model without `CLI` still parse |
| Antigravity | `Antigravity (model-id/effort)`, for example `Antigravity (gemini-4-neon/medium)`. The effort is the T3 option `thought_level`. Use only the efforts that discovery lists for that model |
| Grok Build | `Grok Build (Auto)`. Exception: `Grok Build (gemini-4-neon/effort)` for the overflow reviewer |

## Tiers
| Provider | Model id | Effort | AA index | Tier | Cost per task | Source |
|---|---|---|---|---|---|---|
| Codex | gpt-6.3-astra | low | 43 | mid | not shown | AA 2026-12-13 |
| Codex | gpt-6.3-astra | medium | 57 | strong | not shown | AA 2026-12-13 |
| Codex | gpt-6.3-astra | high | 61 | strong | not shown | AA 2026-12-13 |
| Codex | gpt-6.3-astra | xhigh | 62 | strong | not shown | AA 2026-12-13 |
| Codex | gpt-6.3-astra | max | 64 | strong | not shown | AA 2026-12-13 |
| Codex | gpt-6.2-sol | low | 41 | mid | not shown | AA 2026-12-05 |
| Codex | gpt-6.2-sol | medium | 52 | strong | not shown | AA 2026-12-05 |
| Codex | gpt-6.2-sol | high | 55 | strong | not shown | AA 2026-12-05 |
| Codex | gpt-6.2-sol | xhigh | 56 | strong | not shown | AA 2026-12-05 |
| Codex | gpt-6.2-sol | max | 57 | strong | $1.01 | AA 2026-12-05 |
| Codex | gpt-6.2-astra | low | 46 | mid | not shown | AA 2026-12-05 |
| Codex | gpt-6.2-astra | medium | 57 | strong | not shown | AA 2026-12-05 |
| Codex | gpt-6.2-astra | high | 60 | strong | not shown | AA 2026-12-05 |
| Codex | gpt-6.2-astra | xhigh | 62 | strong | not shown | AA 2026-12-05 |
| Codex | gpt-6.2-astra | max | 62 | strong | $4.00 | AA 2026-12-05 |
| Codex | gpt-6.1-sol (superseded in T3; CLI only) | low | 35 | mid | $0.16 | AA 2026-11-07 |
| Codex | gpt-6.1-sol (superseded in T3; CLI only) | medium | 46 | mid | $0.36 | AA 2026-11-07 |
| Codex | gpt-6.1-sol (superseded in T3; CLI only) | high | 50 | strong | $0.59 | AA 2026-11-07 |
| Codex | gpt-6.1-sol (superseded in T3; CLI only) | xhigh | 52 | strong | $0.76 | AA 2026-11-07 |
| Codex | gpt-6.1-sol (superseded in T3; CLI only) | max | 55 | strong | $1.27 | AA 2026-11-07 |
| Codex | gpt-6-astra (superseded) | low | 43 | mid | $1.42 | AA 2026-11-07 |
| Codex | gpt-6-astra (superseded) | medium | 52 | strong | $2.73 | AA 2026-11-07 |
| Codex | gpt-6-astra (superseded) | high | 55 | strong | $3.24 | AA 2026-11-07 |
| Codex | gpt-6-astra (superseded) | xhigh | 55 | strong | $3.66 | AA 2026-11-07 |
| Codex | gpt-6-astra (superseded) | max | 57 | strong | $6.24 | AA 2026-11-07 |
| Codex | gpt-6.1-terra | low | 29 | cheap | $0.07 | AA 2026-11-07 |
| Codex | gpt-6.1-terra | medium | 38 | mid | $0.17 | AA 2026-11-07 |
| Codex | gpt-6.1-terra | high | 42 | mid | $0.26 | AA 2026-11-07 |
| Codex | gpt-6.1-terra | xhigh | 45 | mid | $0.40 | AA 2026-11-07 |
| Codex | gpt-6.1-terra | max | 51 | strong | $0.96 | AA 2026-11-07 |
| Codex | gpt-6-luna | low | 10 | not routable | $0.01 | AA 2026-11-07 |
| Codex | gpt-6-luna | medium | 18 | not routable | $0.04 | AA 2026-11-07 |
| Codex | gpt-6-luna | high | 21 | not routable | $0.07 | AA 2026-11-07 |
| Codex | gpt-6-luna | xhigh | 23 | not routable | $0.10 | AA 2026-11-07 |
| Codex | gpt-6-luna | max | 28 | cheap | $0.15 | AA 2026-11-07 |
| Codex | gpt-6-sol | any | not on AA | cheap only | unknown | probes P1, P2 pass, 2026-11-07 |
| Codex | gpt-5.6-luna | any | not on AA | cheap only | unknown | probes P1, P2 pass, 2026-11-07 |
| Antigravity | gemini-4-neon | low | 44 | mid | not shown | AA 2026-12-05 |
| Antigravity | gemini-4-neon | medium | 55 | strong | not shown | AA 2026-12-05 |
| Antigravity | gemini-4-neon | high | 60 | strong | not shown | AA 2026-12-05 |
| Antigravity | gemini-4-neon | xhigh | 62 | strong | $6.44 | AA 2026-12-05 |
| Antigravity | gemini-4-carbon | low | 54 | strong | not shown | AA 2026-12-05 |
| Antigravity | gemini-4-carbon | medium | 58 | strong | not shown | AA 2026-12-05 |
| Antigravity | gemini-4-carbon | high | 60 | strong | $7.76 | AA 2026-12-05 |
| Antigravity | gemini-helium | low | 25 | cheap, not routed | $0.21 | AA v5.1.1 2026-12-24 |
| Antigravity | gemini-helium | medium | 40 | mid, not routed | $0.91 | AA v5.1.1 2026-12-24 |
| Antigravity | gemini-helium | high | 50 | mid, not routed | $2.25 | AA v5.1.1 2026-12-24 |
| Antigravity | gemini-4-hydrogen | low | 27 | cheap | not shown | AA 2026-12-05 |
| Antigravity | gemini-4-hydrogen | medium | 41 | mid | not shown | AA 2026-12-05 |
| Antigravity | gemini-4-hydrogen | high | 51 | strong | not shown | AA 2026-12-05 |
| Antigravity | gemini-4-hydrogen | xhigh | 54 | strong | $3.16 | AA 2026-12-05 |
| Antigravity | claude-opus-5-5 | low, medium, high (`thought_level`) | same as the Claude rows | same as the Claude rows | same as the Claude rows | AA 2026-12-05 |
| Antigravity | claude-sonnet-5-5 | low, medium, high (`thought_level`) | same as the Claude rows | same as the Claude rows | same as the Claude rows | AA 2026-12-05 |
| Claude | claude-haiku-5-5 | low | 19 | not routable | $0.04 | AA 2026-11-07 |
| Claude | claude-haiku-5-5 | medium | 25 | cheap | $0.09 | AA 2026-11-07 |
| Claude | claude-haiku-5-5 | high | 30 | cheap | $0.16 | AA 2026-11-07 |
| Claude | claude-haiku-5-5 | xhigh | 35 | mid | $0.25 | AA 2026-11-07 |
| Claude | claude-haiku-5-5 | max | 37 | mid | $0.41 | AA 2026-12-05 |
| Claude | claude-sonnet-5-6 | low | 46 | cheap | $0.56 | AA v5.1.1 2026-12-24; tier is the user role 2026-12-23 |
| Claude | claude-sonnet-5-6 | medium | 49 | mid | $0.74 | AA v5.1 2026-12-22 |
| Claude | claude-sonnet-5-6 | high | 54 | mid | $1.42 | AA v5.1.1 2026-12-24 |
| Claude | claude-opus-5-6 | low | 59 | mid | $1.44 | AA v5.1.1 2026-12-24; tier kept at the engine rank |
| Claude | claude-opus-5-6 | medium | 59 | strong | $1.62 | AA v5.1 2026-12-22 |
| Claude | claude-opus-5-6 | high | 61 | strong | $2.19 | AA v5.1 2026-12-22 |
| Claude | claude-sonnet-5-5 | low | 26 | cheap | $0.51 | AA 2026-11-07 |
| Claude | claude-sonnet-5-5 | medium | 31 | mid | $0.78 | AA 2026-11-07 |
| Claude | claude-sonnet-5-5 | high | 41 | mid | $1.64 (AA 2026-11-07) | AA 2026-12-05 |
| Claude | claude-sonnet-5-5 | xhigh | 50 | strong | $4.09 | AA 2026-11-07 |
| Claude | claude-sonnet-5-5 | max | 55 | strong | $10.02 | AA 2026-11-07 |
| Claude | claude-opus-5-5 | low | 35 | mid | $0.98 | AA 2026-11-07 |
| Claude | claude-opus-5-5 | medium | 48 | strong | $2.45 | AA 2026-11-07 |
| Claude | claude-opus-5-5 | high | 52 | strong | $3.46 | AA 2026-11-07 |
| Claude | claude-opus-5-5 | xhigh | 58 | strong | $6.05 (AA 2026-11-07) | AA 2026-12-05 |
| Claude | claude-opus-5-5 | max | 59 | strong | $10.04 | AA 2026-11-07 |
| Claude | claude-fable-5-2 | low | 54 | strong | $3.10 | AA 2026-11-10 |
| Claude | claude-fable-5-2 | medium | 56 | strong | $3.80 | AA 2026-11-10 |
| Claude | claude-fable-5-2 | high | 62 | strong | $9.08 | AA 2026-11-10 |
| Claude | claude-fable-5-2 | xhigh | 62 | strong | $14.83 | AA 2026-11-10 |
| Claude | claude-fable-5-2 | max | 65 | strong | $26.54 | AA 2026-11-10 |
| Claude | claude-fable-5-1 | low | 39 | mid | $4.47 | AA 2026-11-07 |
| Claude | claude-fable-5-1 | medium | 43 | mid | $5.56 | AA 2026-11-07 |
| Claude | claude-fable-5-1 | high | 47 | mid | $7.54 | AA 2026-11-07 |
| Claude | claude-fable-5-1 | xhigh | 50 | strong | $10.85 | AA 2026-11-07 |
| Claude | claude-fable-5-1 | max | 49 | strong | $12.99 | AA 2026-11-07 |

## Notes
- Retired 2026-12-05: gemini-3.8-flash-low, -medium, -high, gpt-oss-120b-medium, claude-sonnet-4-6, claude-opus-4-6-thinking, gpt-5.6-sol, gpt-5.6-terra. Discovery no longer lists them. Git keeps the history.
- Superseded: gpt-6.1-sol by gpt-6.2-sol, gpt-6-astra by gpt-6.2-astra. Route no new T3 slice to the old models. codex-cli 0.177.4 runs gpt-6.2-sol and gpt-6.3-astra, so `codex exec` routes those (2026-12-13). Their rows stay as history. The gpt-5.6-luna and gpt-6-sol rows stay because discovery still lists them.
- Antigravity also hosts claude-opus-5-5 and claude-sonnet-5-5 with `thought_level` low, medium, high. AA values match the Claude rows. They draw on a separate quota pool. They are the Claude family for review: a reviewer from this pool is not a different family from a Claude builder.
- Fable 5.2 supersedes Fable 5.1 for routing. The 5.1 rows stay as history. Route no new slice to 5.1 when 5.2 is listed.
- High is the effort ceiling across all pools. Higher benchmark rows are historical evidence only. Use the generated matrix and the escalation rules in `routing.md`.
- The probe set is a smoke test, not a ranking. Terra low (AA 29) failed probe P3. Sol low (AA 35) passed it. Luna low (AA 10) passed P1 and P2. A retired Gemini Flash low (AA 23) passed all three, which AA does not support. AA is the tier source.
- The user approved these tiers on 2026-11-07 (DEC-9, tiers v2). A later failed slice check can lower a tier.
- Tiers v3 (AA v5.0.2, 2026-12-05) are approved: decisions D1 to D7, option A each, 2026-12-05. The December 23 ceiling supersedes D8.

## Probes
Both probes are read-only. Run each at the lowest routable effort.
- P1: the first reply line is exactly `PROBE-OK`.
- P2: read `package.json` and report its name and the number of keys under `scripts`.

Results, 2026-12-05: gemini-4-neon, gemini-4-carbon, and gemini-4-hydrogen at low passed P1 and P2. gpt-6.2-sol and gpt-6.2-astra are not yet probed (Codex usage limit).
