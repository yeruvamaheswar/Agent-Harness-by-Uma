# Model tiers

Read this before you fill `Model:`, `Review:`, or `Fallback:`. The lead reads this file. No code reads it.

The tiers rank capability. They do not rank price. Costs are API prices per task, not subscription usage.

## Rules
- Size the slice first: cheap, mid, or strong. The size rubric is in `routing.md`.
- Pick the cheapest listed model and the lowest effort whose tier is at or above the size. Use any routable provider. Start from the "Routing table (release 1.7.0)" below; the size is the floor.
- Use only a model that the live discovery lists, and only an effort that discovery advertises for it.
- Tier cut-offs on the AA index: cheap 25 or more, mid 31 or more, strong 48 or more. Below 25, the pair is not routable for build work.
- Anchors: Claude Haiku 5.5 medium is the cheap rung (25). Claude Sonnet 5.5 medium is the mid rung (31). Claude Opus 5.5 medium is the strong rung (48).
- A model that is not on AA, but passed probes P1 and P2 (see "Probes" below), is cheap only. A real slice check or a later probe can raise it.
- A discovered model with no row here is `tier unknown`. Route no build slice to it until the user sets its tier. Today these are `tier unknown`: the 3 Antigravity Orchestrators (Neon, Carbon, Argon), composer-2.5, and fable-5.
- Never guess a tier from a model name.
- Verify the numbers on artificialanalysis.ai before each release. Source: Artificial Analysis Intelligence Index v5.0.2, per-model pages read 2026-12-05 through a summarizing reader. AA shows cost per task only at each model's top effort. Write `not shown` for other efforts. Never estimate a cost.
- Grok Build is not in this table. Grok Build stays `Grok Build (Auto)` (underlying provider: `cursor`; plans may still write `Cursor (auto)`, and the engine reads both), even though the host lists named Grok Build models (decision D6, 2026-12-05). One exception: Neon via Grok Build as the overflow reviewer is written `Grok Build (gemini-4-neon/effort)` ("Pools and start cost" in `routing.md`).
- Grok is not in this table. Grok reviews only. The Grok provider is disabled on this host, so Grok has no route while it stays disabled.

## Routing table (release 1.7.0)
Use this table first, for the lead and for every child. Pick the lightest row and effort that fits the subtask. Never default a child to Opus or Fable. Spend only subscription quota. Codex runs only through `codex exec` (gpt-6.1-sol); T3 Codex children and gpt-6.2 models are not used.

| Task | Default | Fallback (other pool) | Escalate when | Basis |
|---|---|---|---|---|
| Search, read logs, summarize, mechanical edit (up to 3 files) | `Claude (haiku/medium)` (25, cheap) | `Antigravity (gemini-4-hydrogen/low)` (27, cheap) | Check fails once, or work grows past 3 files: sonnet/medium | AA tiers 2026-12-05 |
| Scoped coding and tests | `Claude (sonnet/medium)` (31, mid) | `Codex CLI (gpt-6.1-sol/medium)` (46, mid), then `Antigravity (gemini-4-hydrogen/medium)` (41, mid) | One failed check after one fix: sonnet/high, then opus/medium | AA tiers |
| Visual and UI work | `Claude (sonnet/high)` (41, mid) with the Impeccable skill and a browser check | `Antigravity (gemini-4-neon/medium)` (55); `Grok Build (Auto)` for hands-on edits (D6) | Layout check fails twice: opus/medium | AA tiers; WebDev Arena 2026-12-06 to 12-10: Opus 5.5 and Fable 5.2 lead, Sonnet 5.5 third, Gemini 4 Neon and Carbon top 8 |
| Architecture, hard bugs | `Claude (opus/medium)` (48, strong) | `Antigravity (gemini-4-carbon/low)` (54, strong) | Two failed checks or no root cause in 30 minutes: opus/high, then fable/medium | AA tiers |
| Auth, secrets, data deletion, installers, public release, money | `Claude (opus/high)` (52) | `Antigravity (gemini-4-carbon/medium)` (58) | A high finding: second reviewer | AA tiers |
| Review of a risk slice (other family) | `Antigravity (gemini-4-neon/medium)` (55) | `Codex CLI (gpt-6.1-sol/high)` (50) | A high finding: fix, one re-review | AA tiers |
| Lead of a long or many-child run | `Claude (opus/medium)` | none | Only with a written reason: fable/medium | AA tiers |
| Scheduled housekeeping | `Claude (haiku/medium)` | none: skip the run | never | AA tiers |

- Benchmarks fill gaps only when this table is updated, never during a task. The UI row is the only benchmark-filled row.
- The sections "Claude starting points" and "Cross-provider starting points" below are 1.6.x history. Where they differ from this table, this table wins.

## New model check
Run this check at the first `orchestrator_capabilities` call of a thread. It compares names only, so it costs no lookup.
1. Compare each discovered model id with "Known models" below.
2. All known: continue. Do not look up benchmarks.
3. A new id: it is `tier unknown`, so route nothing to it until the user sets its tier. Refresh the ranking once, before the next delegation, so the proposed tier is ready. If the current task cannot wait, finish it with known models and refresh right after.
4. Refresh: read the AA index for each effort of the new model on artificialanalysis.ai. Add its rows to "Tiers". Fill a gap such as UI work from WebDev Arena. Change a row of the routing table only when the new model is a lighter fit or a better fallback. Add the id to "Known models" with the date.
5. Make the edit in the harness repo (`Agent-Harness-by-Uma`), not the task repo, on its own branch. Commit it there and tell the user in one line: the model, the proposed tier, and any routing row it would change. Route to the model after the user approves the tier.
6. A model with no AA page stays `tier unknown` until it passes probes P1 and P2; then it is cheap only.

Known models (checked 2026-12-10):
- Codex: gpt-6.2-sol, gpt-6.2-astra, gpt-6.1-terra, gpt-6.1-sol, gpt-6-astra, gpt-6-sol, gpt-6-luna, gpt-5.6-luna.
- Claude: claude-opus-5-5, claude-sonnet-5-5, claude-haiku-5-5, claude-fable-5-2.
- Antigravity: gemini-4-neon, gemini-4-carbon, gemini-4-hydrogen, claude-opus-5-5, claude-sonnet-5-5, gemini-pro-orchestrator-neon, gemini-pro-orchestrator, gemini-pro-orchestrator-argon (the 3 Orchestrators are `tier unknown`).
- Grok Build: default (auto), grok-4.7, grok-4.6, composer-2.5, gemini-4-neon, gpt-6.2-sol, gpt-6.1-sol, gpt-6-sol. Known, but not tiered or routed by name: Grok Build stays `Grok Build (Auto)` (D6).

## Plan values
| Provider | Plan line |
|---|---|
| Claude | `Claude (sonnet/medium)`. The name is the tier: haiku, sonnet, opus, fable |
| Codex | `Codex (model-id/effort)`, for example `Codex (gpt-6.1-terra/low)` |
| Antigravity | `Antigravity (model-id/effort)`, for example `Antigravity (gemini-4-neon/medium)`. The effort is the T3 option `thought_level`. Use only the efforts that discovery lists for that model |
| Codex CLI | `Codex CLI (gpt-6.1-sol/effort)`: a mid review the lead runs by hand with `codex exec`. The engine hands it off and never starts it |
| Grok Build | `Grok Build (Auto)`. Exception: `Grok Build (gemini-4-neon/effort)` for the overflow reviewer |

## Claude starting points
For Claude, pick the start from this table first. The AA tier is the floor: the start must be at or above the slice size. If the table start is below the size, move up to the size.

| Situation | Start | Effort |
|---|---|---|
| Unsure, everyday engineering, multi-PR features | `Claude (opus/medium)` | medium, then high |
| Well-scoped code: bug fix, spec-driven feature | `Claude (sonnet/medium)` | medium, then high |
| Repeated agent tasks: investigation, review, drafting | `Claude (sonnet/medium)` | medium |
| Subagents that search, read logs, summarize | `Claude (haiku/medium)` or `Claude (sonnet/medium)` | medium (guide: model default) |
| Classification, routing, extraction | `Claude (haiku/medium)` | medium |
| Chat a person waits on | `Claude (sonnet/low)` or `Claude (sonnet/medium)` | low or medium |
| Computer use, vision-heavy | `Claude (opus/medium)` | medium |
| Major refactor, migration, architecture, leading many subagents, long unattended runs | `Claude (fable/medium)` | medium, then high |

Source: https://claude.dev/blog/which-claude-model-should-you-build-with/, read 2026-11-10.

## Cross-provider starting points
Primary follows "Claude starting points" where Claude fits. Alternate is the cheapest capable model from another provider. The reviewer is from another family, at or above the slice size.

| Work | Size | Primary | Alternate (other provider) | Reviewer (other family) | Escalation |
|---|---|---|---|---|---|
| Search, read logs, summarize | cheap | `Claude (haiku/medium)` | `Codex (gpt-6.1-terra/low)` | deterministic check, or none | haiku/high |
| Small edit with a test gate | cheap | `Codex (gpt-6.1-terra/low)` | `Claude (haiku/high)` | CI | terra/medium |
| Classification, extraction | cheap | `Claude (haiku/medium)` | `Antigravity (gemini-4-hydrogen/low)` | sample check | haiku/high |
| Well-scoped code, bug fix | mid | `Claude (sonnet/medium)` | `Codex CLI (gpt-6.1-sol/medium)` | `Antigravity (gemini-4-neon/low)` or `Codex CLI (gpt-6.1-sol/medium)` (R-D3, R-D4 in routing.md) | sonnet/high, then opus/medium |
| Investigation, drafting, review | mid | `Claude (sonnet/medium)` | `Antigravity (gemini-4-hydrogen/medium)` | not needed for drafts | sonnet/high |
| Everyday engineering, unsure | strong | `Claude (opus/medium)` | `Codex (gpt-6.2-sol/medium)` | `Antigravity (gemini-4-neon/medium)`, or `Codex (gpt-6.2-sol/medium)` through T3 only when Neon cannot (R-D3) | opus/high, then fable/medium |
| Security, auth, redaction, engine | strong | `Claude (opus/high)` | `Codex (gpt-6.2-sol/high)` | `Codex (gpt-6.2-sol/high)` plus a second-family pass by `Antigravity (gemini-4-neon/medium)` | fable/medium; Codex: sol/xhigh, sol/max, then astra/medium (D8) |
| Architecture, migration, lead, long unattended | strong (top) | `Claude (fable/medium)` | `Codex (gpt-6.2-sol/max)` | `Antigravity (gemini-4-neon/high)` or `Codex (gpt-6.2-sol/max)` | fable/high, then Fallback; Codex: astra/medium only after sol/max fails (D8) |
| Batch evals and probes | any | lowest routable effort first | same | none | rerun only failures one level up |
| Claude usage limit reached | as slice | `Antigravity (claude-opus-5-5/effort)` or `Antigravity (claude-sonnet-5-5/effort)`, same effort | Codex at the slice size | unchanged | unchanged |
| Codex usage limit reached (reviewer) | as slice | `Antigravity (gemini-4-neon/medium)` | `Antigravity (gemini-4-carbon/low)` | n/a | never a mid reviewer on a strong slice |

- Gemini 4 Neon at medium (AA 55) is a strong-tier alternate builder for strong slices. Use it only after it passes the probes and one real slice check. Opus stays first for terminal-heavy work and for review (decision D7).

## Tiers
| Provider | Model id | Effort | AA index | Tier | Cost per task | Source |
|---|---|---|---|---|---|---|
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
- Escalation reaches `max` only on the Codex ladder of D8: gpt-6.2-sol climbs to `max`, then gpt-6.2-astra climbs to `max` (see "Fallback and escalation" in `routing.md`). For every other model, rows at `max` show the capability of the model, not a routing target.
- The probe set is a smoke test, not a ranking. Terra low (AA 29) failed probe P3. Sol low (AA 35) passed it. Luna low (AA 10) passed P1 and P2. A retired Gemini Flash low (AA 23) passed all three, which AA does not support. AA is the tier source.
- The user approved these tiers on 2026-11-07 (DEC-9, tiers v2). A later failed slice check can lower a tier.
- Tiers v3 (AA v5.0.2, 2026-12-05) are approved: decisions D1 to D7, option A each, 2026-12-05. D8 (2026-12-05) replaces D4: Codex climbs gpt-6.2-sol to `max` before any gpt-6.2-astra step.

## Probes
Both probes are read-only. Run each at the lowest routable effort.
- P1: the first reply line is exactly `PROBE-OK`.
- P2: read `package.json` and report its name and the number of keys under `scripts`.

Results, 2026-12-05: gemini-4-neon, gemini-4-carbon, and gemini-4-hydrogen at low passed P1 and P2. gpt-6.2-sol and gpt-6.2-astra are not yet probed (Codex usage limit).
