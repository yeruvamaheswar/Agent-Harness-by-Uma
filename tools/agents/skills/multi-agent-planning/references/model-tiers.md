# Model tiers

Read this before you fill `Model:`, `Review:`, or `Fallback:`. The routing table below is generated from `routing-table.json`, the single source of truth; `scripts/routing.ts` and the engine read that JSON. This file adds the tier of each model and effort.

The tiers rank capability. They do not rank price. Costs are API prices per task, not subscription usage.

## Rules
- Size the slice first: cheap, mid, or strong. The size rubric is in `routing.md`.
- Start from the routing table below; the size is the floor. No provider is a default: each row names the best fit for its task, and its parallel wave spreads same-type slices across providers.
- Use only a model that the live discovery lists, and only an effort that discovery advertises for it.
- Tier cut-offs on the AA index: cheap 25 or more, mid 31 or more, strong 48 or more. Below 25, the pair is not routable for build work.
- Anchors: Claude Haiku 5.5 medium is the cheap rung (25). Claude Sonnet 5.5 medium is the mid rung (31). Claude Opus 5.5 medium is the strong rung (48).
- A model that is not on AA, but passed probes P1 and P2 (see "Probes" below), is cheap only. A real slice check or a later probe can raise it.
- A discovered model with no row here is `tier unknown`. Route no build slice to it until the user sets its tier. Today these are `tier unknown`: the 3 Antigravity Orchestrators (Neon, Carbon, Argon), composer-2.5, and fable-5.
- Never guess a tier from a model name.
- Source: Artificial Analysis Intelligence Index v5.0.2, leaderboard and per-model pages read 2026-12-13 (the 2026-12-05 values below were unchanged). AA shows cost per task only at each model's top effort. Write `not shown` for other efforts. Never estimate a cost.
- Grok Build is not in "Tiers". Grok Build stays `Grok Build (Auto)` (underlying provider: `cursor`; plans may still write `Cursor (auto)`, and the engine reads both), even though the host lists named Grok Build models (decision D6, 2026-12-05). One exception: Neon via Grok Build as the overflow reviewer is written `Grok Build (gemini-4-neon/effort)`. For reference, Grok 4.7 scores 31 to 35 on AA (mid).
- Grok is not in this table. Grok reviews only. The Grok provider is disabled on this host (no T3 provider, 2026-12-13), so Grok has no route while it stays disabled.

## Routing table
<!-- routing-table:start -->
Generated from `routing-table.json` (release 1.7.1, last verified 2026-12-13, stale after 21 days). Do not edit this block; edit the JSON and run `routing.ts render --write`.

| Task | Size | Primary | Fallback (other provider) | Parallel wave | Reviewer of the primary | Escalate when | Basis |
|---|---|---|---|---|---|---|---|
| Search, read logs, summarize, mechanical edit (up to 3 files) | cheap | `Antigravity (gemini-4-hydrogen/low)` | `Claude (haiku/medium)` | `Antigravity (gemini-4-hydrogen/low)`, `Claude (haiku/medium)`, `Grok Build (Auto)` | CI | Check fails once, or work grows past 3 files: gemini-4-hydrogen/medium | AA: Hydrogen low 27, Haiku medium 25; Google pool 100% free |
| Scheduled housekeeping | cheap | `Antigravity (gemini-4-hydrogen/low)` | `Claude (haiku/medium)` | `Antigravity (gemini-4-hydrogen/low)`, `Claude (haiku/medium)` | CI | never: skip the run | AA: Hydrogen low 27; keeps the Claude pool for judgment work |
| Docs and multi-file prose from a clear outline | mid | `Antigravity (gemini-4-hydrogen/medium)` | `Claude (sonnet/medium)` | `Antigravity (gemini-4-hydrogen/medium)`, `Claude (sonnet/medium)`, `Codex CLI (gpt-6.1-sol/low)` | `Codex CLI (gpt-6.1-sol/medium)` | Review finds a wrong fact: gemini-4-hydrogen/high | AA: Hydrogen medium 41, Sonnet medium 31, Sol low 35 |
| Scoped coding and tests from a clear spec | mid | `Antigravity (gemini-4-neon/low)` | `Codex CLI (gpt-6.1-sol/medium)` | `Antigravity (gemini-4-neon/low)`, `Codex CLI (gpt-6.1-sol/medium)`, `Grok Build (Auto)`, `Claude (sonnet/medium)` | `Codex CLI (gpt-6.1-sol/medium)` | One failed check after one fix: the same model one effort up, then Fallback | User choice 2026-12-13: Neon over Sol and Hydrogen; AA: Neon low 44, Sol medium 46, Sonnet medium 31; Codex probe first |
| Refactors, hands-on multi-file edits, bounded merge conflicts | mid | `Grok Build (Auto)` | `Codex CLI (gpt-6.1-sol/medium)` | `Grok Build (Auto)`, `Codex CLI (gpt-6.1-sol/medium)`, `Claude (sonnet/medium)` | `Antigravity (gemini-4-neon/low)` | Grok Build rerun with the failing output, then Fallback | Portfolio fit: Grok Build does hands-on edits (D6) |
| Visual and UI work (Impeccable skill and a browser check) | mid | `Grok Build (Auto)` | `Claude (sonnet/high)` | `Grok Build (Auto)`, `Antigravity (gemini-4-neon/medium)`, `Claude (sonnet/high)` | `Antigravity (gemini-4-neon/low)` | Layout check fails twice: Claude (opus/medium) | WebDev Arena 2026-12-10: Opus, Fable, Sonnet, Neon, Carbon in the top 8; Grok Build reads ~/.claude/skills |
| Architecture, hard bugs, cross-module contracts | strong | `Claude (opus/medium)` | `Antigravity (gemini-4-carbon/low)` | `Claude (opus/medium)`, `Antigravity (gemini-4-carbon/low)` | `Antigravity (gemini-4-neon/medium)` | Two failed checks or no root cause in 30 minutes: opus/high, then fable/medium | D7: Opus first for terminal-heavy work; AA: Opus medium 48, Carbon low 54 |
| Auth, secrets, data deletion, installers, public release, money | strong | `Claude (opus/high)` | `Antigravity (gemini-4-carbon/medium)` | `Claude (opus/high)` | `Antigravity (gemini-4-neon/medium)` | A high finding: a second reviewer from a third provider | AA: Opus high 52, Carbon medium 58; one builder at a time on risk work |
| Lead of a long or many-child run | strong | `Claude (opus/medium)` | none | none | `Antigravity (gemini-4-neon/medium)` | Only with a written reason: fable/medium | Claude lead decides fallback (user decision) |

Review rule: The reviewer is the first entry of the chain for the slice size whose provider differs from the builder's and whose model family differs where both are known. Chains: cheap: CI; mid: `Antigravity (gemini-4-neon/low)` > `Codex CLI (gpt-6.1-sol/medium)` > `Claude (sonnet/medium)`; strong: `Antigravity (gemini-4-neon/medium)` > `Codex CLI (gpt-6.1-sol/high)` > `Claude (opus/medium)`.
<!-- routing-table:end -->

- Change the table only through the `refresh-models` skill: edit `routing-table.json`, run `routing.ts diff`, get the user's approval, then `routing.ts render --write` and `npm test`.
- `routing.ts check` prints `STALE` when `last_verified` is older than `stale_after_days`. Run `refresh-models` first, then route.

## New model check
Run this check at the first `orchestrator_capabilities` call of a thread. It compares names only, so it costs no lookup.
1. Compare each discovered model id with "Known models" below.
2. All known: continue. Do not look up benchmarks.
3. A new id: it is `tier unknown`, so route nothing to it until the user sets its tier. Run the `refresh-models` skill once, before the next delegation, so the proposed tier is ready. If the current task cannot wait, finish it with known models and refresh right after.
4. A model with no AA page stays `tier unknown` until it passes probes P1 and P2; then it is cheap only.

Known models (checked 2026-12-13):
- Codex: gpt-6.3-astra (tier approved 2026-12-13; T3 only, so not routed while Codex is CLI-only), gpt-6.2-sol, gpt-6.2-astra, gpt-6.1-terra, gpt-6.1-sol, gpt-6-astra, gpt-6-sol, gpt-6-luna, gpt-5.6-luna.
- Claude: claude-opus-5-5, claude-sonnet-5-5, claude-haiku-5-5, claude-fable-5-2.
- Antigravity: gemini-4-neon, gemini-4-carbon, gemini-4-hydrogen, claude-opus-5-5, claude-sonnet-5-5, gemini-pro-orchestrator-neon, gemini-pro-orchestrator, gemini-pro-orchestrator-argon (the 3 Orchestrators are `tier unknown`).
- Grok Build: default (auto), grok-4.7, grok-4.6, composer-2.5, gemini-4-neon, gpt-6.2-sol, gpt-6.1-sol, gpt-6-sol. Known, but not tiered or routed by name: Grok Build stays `Grok Build (Auto)` (D6).

## Plan values
| Provider | Plan line |
|---|---|
| Claude | `Claude (sonnet/medium)`. The name is the tier: haiku, sonnet, opus, fable |
| Codex CLI | `Codex CLI (gpt-6.1-sol/effort)`. Codex runs only through `codex exec` (1.7.0): the lead runs it in the background with a log file; the engine hands it off and never starts it. Old plans that name a Codex model without `CLI` still parse |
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
- Superseded: gpt-6.1-sol by gpt-6.2-sol, gpt-6-astra by gpt-6.2-astra. Route no new T3 slice to the old models. Exception: gpt-6.1-sol stays in use through `codex exec`, because the CLI on the ChatGPT account has no gpt-6.2 model (`Codex CLI (gpt-6.1-sol/low or medium)` for mid reviews). Their rows stay as history. The gpt-5.6-luna and gpt-6-sol rows stay because discovery still lists them.
- Antigravity also hosts claude-opus-5-5 and claude-sonnet-5-5 with `thought_level` low, medium, high. AA values match the Claude rows. They draw on a separate quota pool. They are the Claude family for review: a reviewer from this pool is not a different family from a Claude builder.
- Fable 5.2 supersedes Fable 5.1 for routing. The 5.1 rows stay as history. Route no new slice to 5.1 when 5.2 is listed.
- D8 is suspended while Codex runs only through `codex exec` (1.7.0). History: escalation reached `max` only on the Codex ladder of D8: gpt-6.2-sol climbs to `max`, then gpt-6.2-astra climbs to `max` (see "Fallback and escalation" in `routing.md`). For every other model, rows at `max` show the capability of the model, not a routing target.
- The probe set is a smoke test, not a ranking. Terra low (AA 29) failed probe P3. Sol low (AA 35) passed it. Luna low (AA 10) passed P1 and P2. A retired Gemini Flash low (AA 23) passed all three, which AA does not support. AA is the tier source.
- The user approved these tiers on 2026-11-07 (DEC-9, tiers v2). A later failed slice check can lower a tier.
- Tiers v3 (AA v5.0.2, 2026-12-05) are approved: decisions D1 to D7, option A each, 2026-12-05. D8 (2026-12-05) replaces D4: Codex climbs gpt-6.2-sol to `max` before any gpt-6.2-astra step.

## Probes
Both probes are read-only. Run each at the lowest routable effort.
- P1: the first reply line is exactly `PROBE-OK`.
- P2: read `package.json` and report its name and the number of keys under `scripts`.

Results, 2026-12-05: gemini-4-neon, gemini-4-carbon, and gemini-4-hydrogen at low passed P1 and P2. gpt-6.2-sol and gpt-6.2-astra are not yet probed (Codex usage limit).
