# Released instruction bundles

This folder holds every published version of the harness policy. Each numbered folder is an immutable, reviewed snapshot. It contains the core policy, the approved reference documents, and one generated copy of the policy for each supported agent platform.

All platform files in one release come from the same core policy. They differ only in format.

Do not edit anything in this folder by hand. To change the policy, publish a new version (see [Publish a new release](#publish-a-new-release)).

## Releases

| Version | Created (UTC) | Source | Digest (SHA-256, first 12) |
| --- | --- | --- | --- |
| [1.11.0](1.11.0/) | 2027-01-01 | Local files (`--bootstrap`) | `39ca4cd05db6` |
| [1.10.0](1.10.0/) | 2026-12-31 | Local files (`--bootstrap`) | `77193e0d91f7` |
| [1.9.0](1.9.0/) | 2026-12-23 | Local files (`--bootstrap`) | `a10f96571165` |
| [1.8.0](1.8.0/) | 2026-12-17 | Local files (`--bootstrap`) | `c933ccfe8dd6` |
| [1.7.0](1.7.0/) | 2026-12-11 | Local files (`--bootstrap`) | `9116252ecd3f` |
| [1.6.6](1.6.6/) | 2026-12-06 | Local files (`--bootstrap`) | `f80d8b1b2dd8` |
| [1.6.5](1.6.5/) | 2026-12-05 | Local files (`--bootstrap`) | `9b771bfee44e` |
| [1.6.4](1.6.4/) | 2026-12-05 | Local files (`--bootstrap`) | `609a0b9bb40b` |
| [1.6.3](1.6.3/) | 2026-11-13 | Local files (`--bootstrap`) | `609a0b9bb40b` |
| [1.6.2](1.6.2/) | 2026-11-13 | Local files (`--bootstrap`) | `ce5bd8d503fd` |
| [1.6.1](1.6.1/) | 2026-11-10 | Local files (`--bootstrap`) | `823216b459da` |
| [1.6.0](1.6.0/) | 2026-11-09 | Local files (`--bootstrap`) | `b5ba4fe5b88b` |
| [1.5.9](1.5.9/) | 2026-11-07 | Local files (`--bootstrap`) | `4e30bf0804c1` |
| [1.5.8](1.5.8/) | 2026-11-07 | Local files (`--bootstrap`) | `14de141faa64` |
| [1.5.6](1.5.6/) | 2026-11-06 | Local files (`--bootstrap`) | `ecf3ff7753fc` |
| [1.5.5](1.5.5/) | 2026-11-05 | Local files (`--bootstrap`) | `69ed4a6d71c8` |
| [1.5.4](1.5.4/) | 2026-11-05 | Local files (`--bootstrap`) | `0da09b780120` |
| [1.5.3](1.5.3/) | 2026-11-04 | Local files (`--bootstrap`) | `9d8a085e7195` |
| [1.5.2](1.5.2/) | 2026-11-04 | Local files (`--bootstrap`) | `160fb20e810e` |
| [1.5.1](1.5.1/) | 2026-10-26 | Local files (`--bootstrap`) | `7e31fc1ad442` |
| [1.5.0](1.5.0/) | 2026-10-26 | Local files (`--bootstrap`) | `edeee3f30da8` |
| [1.4.3](1.4.3/) | 2026-10-13 | Local files (`--bootstrap`) | `eb3efd7bd143` |
| [1.4.2](1.4.2/) | 2026-10-13 | Notion export, 2026-10-13 | `a14e2c1eb560` |
| [1.4.1](1.4.1/) | 2026-10-05 | Notion export, 2026-10-05 | `bb160e9b41d0` |
| [1.4.0](1.4.0/) | 2026-10-05 | Notion export, 2026-10-05 | `593881d332fb` |
| [1.3.1](1.3.1/) | 2026-10-05 | Notion export, 2026-10-05 | `8f0c7123327d` |
| [1.3.0](1.3.0/) | 2026-10-05 | Notion export, 2026-10-05 | `5fbf3e316cf9` |
| [1.2.0](1.2.0/) | 2026-10-04 | Notion export, 2026-10-04 | `98bec0803f96` |
| [1.1.0](1.1.0/) | 2026-09-25 | Notion export, 2026-09-25 | `aa8f120930f8` |
| [1.0.0](1.0.0/) | 2026-09-25 | Local bootstrap files | `9b93d6e04749` |

Note for old plans: in standard, sprint, and deep mode, the lint now warns (L2) on a slice other than the wave-1 tracer that does not reach the tracer through `Depends on:`. Waves no longer gate a start, so a later-wave slice with `Depends on: none` can start early. Add the missing dependencies.

The full digest and provenance of each release are in its `release.json` and its `README.md`.

### What changed

- **1.11.0**
  - Agents state a finish line first: goal, pass check, exclusions and time limit.
  - The last line of each final message is `THREAD FINISHED: you can close it.` or `THREAD OPEN:` plus what failed or waits.
  - Agents ask for every approval up to the finish line once. They make no offers at the end.
  - The skill `render-rules` is gone. The repo ships 11 skills.
  - `knowledge/core.md` is 6,996 of 7,000 bytes.
- **1.10.0**
  - Two skills are gone. `make-it-verifiable` is now the "Before code" part of `verify`. `thread-continuity` is retired.
  - At a time limit, an agent starts nothing new, saves checked work, writes a checkpoint and reports. The user starts the next session.
  - New rules for tests, shift-left checks, invariants and plain English. Replies follow about 80% ASD-STE100.
  - There is one diagram rule, in the `html-explainer` skill (`references/wave-lane.md`).
  - `autonomous-engineering` has an OPTIMIZE mode for measured speed-ups.
  - `knowledge/core.md` is 6,982 of 7,000 bytes.
- **1.9.0**
  - Agents start on the lightest model that can do the task. Effort stops at `high`; after that, the lead switches to another capable model.
  - There is no fixed swarm size. One agent is the default. The lead adds workers only while each one saves time or work.
  - Pace is a stated priority. Fast-path work runs the affected tests once, the full suite once, and one review from another model family, with no video.
  - Big jobs agree a goal, a pass check, and a time limit first. The default limit is 60 minutes.
  - The routing matrix covers the 5.6 models. Default model ranks follow the documented tiers, and a test checks them.
  - The engine remembers which provider and route a stopped worker used, so recovery offers only workers that can start.
  - `knowledge/core.md` is 6,988 of 7,000 bytes.
- **1.8.0**
  - A slice passes its checks before any review. `triage.ts` gives small, low-risk changes a fast path.
  - After 2 review rejections or 2 resumes, the lead asks the user.
  - Telemetry feeds the pool budget. Documents and skill descriptions have size limits.
- **1.7.0**
  - Replies are 120 words or less: the result, then how it was checked.
  - `drift-check` runs once, before the final report or handoff.
  - Agents commit on a slice branch without asking. Push, merge, and commits to the default branch still need approval.
  - A provider switch or quota stop records the branch, last verified step, and side effects in the plan.
- **1.6.6**
  - X renamed Cursor to Grok Build. The core policy line now says "`auto` on Grok Build only". Docs and skill text say Grok Build. `knowledge/core.md` is 6,990 of 7,000 bytes.
  - The ids stay: the platform `cursor`, `install cursor-files`, `confirm cursor-user-rules`, the `cursor-agent` command, and the plan owner text `Cursor (auto)`. Renaming them would break installer state, evals, and plan parsing.
  - `grok` and a bare `agent` run a separate Grok Build CLI. It reads `~/.grok/AGENTS.md`, not User Rules. The harness does not install there yet. See [docs/platforms.md](../docs/platforms.md#grok-build-formerly-cursor).
  - Antigravity loads skills from `~/.agents/skills/` (observed in a fresh `agy -p` session). The platform record now lists that root.
  - The core tests check that the Antigravity copy matches the other platform copies.
- **1.6.5**
  - New skill `drift-check`. It checks for drift and hallucination after each verified slice and each finished wave.
  - `drift-check` is the default for planned and multi-agent work. Run it also before a handoff or a report.
  - The check takes times only from `date -u`. It never writes a time that it did not read from the clock.
  - `md-view.sh` warns when an `## Execution state` line dated 2026-12-06 or later records a verified slice or a finished wave and no drift-check line follows it.
  - The core policy has one new line for `drift-check`. One line changes "sign of drift" to "drift". `knowledge/core.md` is 6,986 of 7,000 bytes.
  - D8: Codex climbs gpt-6.2-sol through low, medium, high, xhigh, and max. It uses gpt-6.2-astra only after Sol max fails, or when no other strong model is free.
- **1.6.4**
  - The core policy and documents are the same as 1.6.3. The digest is the same. Only the release line changed.
  - The release marks the routing work in PRs #33 to #36. That work is in the skills and the engine, not in the core policy.
  - Plans have a `Model selection policy` section and a `Model results` table.
  - Model tiers v3: GPT-6.2 Sol and Astra; Gemini 4 Neon, Carbon, and Hydrogen. Older models are marked superseded.
  - Antigravity effort uses the T3 option `thought_level`. Write it as `Antigravity (model-id/effort)`.
  - A reviewer is at least the slice tier. A reviewer from another family is preferred.
  - Codex past `high` moves from gpt-6.2-sol to gpt-6.2-astra at `medium`.
- **1.6.3**
  - Wording-only cuts in `knowledge/core.md` for headroom: 6,865 of 7,000 bytes (1.6.2 was at 7,000). No rule was added, removed, or moved. Two T3 Code bullets became one.
  - [`1.6.3/RULE-MAP.md`](1.6.3/RULE-MAP.md) maps every 1.6.2 line to its 1.6.3 line and marks 3 lines whose meaning may have changed.
- **1.6.2**
  - "Show work visually" now asks for one in-thread diagram, rendered in the host (T3 HTML, Mermaid), not a browser page or text sketch. Filled boxes set their text color. HTML boxes open a TL;DR via `popovertarget`, not script.
- **1.6.1**
  - "Context and agents": Claude starts from the `multi-agent-planning` table. After a failed check, Claude past `high` goes one model up at `medium`.
  - Parallel slices: "only when independent and in separate files". Shorter wording in the approval and thread-message rules.
  - The `subagent-budget` line now says it sets child models.
- **1.6.0**
  - New section "Decisions and questions". GREEN decisions are made and recorded. AMBER decisions pick what evidence supports and record the assumption and a rollback. RED items (destructive acts, money, deploys, production data, security or auth, missing credentials, conflicting requirements, commit, push, merge, work repos) are asked once, in the preflight batch, and block only their dependent work.
  - Look before you ask: the request, the repo, the plan, the ledger, and memory. User instructions and project rules beat ledger entries; the newer user source wins; a denied permission is an answer.
  - "grill-me" no longer stops everything when no one can answer: record the questions with your recommended answers, build what they do not block, and stop only the blocked part.
  - "multi-agent-planning" plans only when the user asks only for a plan.
  - Wording shortened in several rules. `knowledge/core.md` stays under 7,000 bytes.
  - Ships with the `ae` engine failover and decision continuity change (pull request 20): the `ae decide` ledger, interruptions, launch keys, a lead lease, the one handoff packet, and the refusal guard. The skills `autonomous-engineering`, `multi-agent-planning`, `grill-me`, `continue-work`, and `subagent-budget` are installed from this source.
- **1.5.9**
  - "Context and agents" now says `auto` applies on Cursor only. A Codex slice names its model and effort, for example `gpt-6.1-terra/medium`.
- **1.5.8**
  - "Context and agents" adds a model rule. Give each slice the cheapest model and effort that can meet its goal. Rerun one level higher only after a failed check.
  - The `subagent-budget` line no longer says it caps child count. It sets no fixed cap.
- **1.5.6**
  - "Show work visually" adds a click rule. In an HTML diagram, each box opens a short TL;DR when clicked, through `popovertarget` and no script.
  - `references/agent-design.md` adds section 7, "Clickable Report Diagrams", with a reusable HTML pattern.
- **1.5.5**
  - The verification rule in "Before changing code" adds a guardrail. Ask the user before any sign-up, payment, email to a real person, or use of production data.
- **1.5.4**
  - "Working principles" adds an ID rule. When you name an ID, such as R1 or A7, say what it means at its first use in each message.
  - "Working principles" adds a decision rule. Explain each item under an approval request: what it is, what it changes, and the options.
  - "Working principles" adds a thread rule. Keep thread messages short. Put a whole plan, report, or log in a file and give the path.
  - "Before changing code" adds a verification rule. Ask how to make the change fully verifiable, prefer the real artifact, and name the evidence you will keep.
- **1.5.3**
  - The screenshot fallback now applies whenever you cannot record, not only when no recorder exists.
  - The UI video rule gains a second fallback. If you cannot take screenshots, say so and list the UI states in a table.
- **1.5.2**
  - "Working principles" adds a visual rule. Lead each plan, progress, handoff, and final report with one diagram, rendered in the host or as a Mermaid block.
  - "Working principles" adds a UI video rule. Show a video mock before UI work and a browser preview recording after it. Serve local files on 127.0.0.1 only for the recording.
- **1.5.1**
  - The "On-demand skills" section names `subagent-budget`. Load it before any subagent, `delegate_task`, or parallel fan-out. It caps the count, the model, and the effort.
- **1.5.0**
  - The "On-demand skills" section names `multi-agent-planning`. Use it for work with 2 or more slices, agent and model routing, or parallel agents. It plans only unless execution is asked.
- **1.4.3**
  - A new product, or an ambiguous or significant request, goes to the `grill-me` skill first: before code and before any design or build skill. If no one can answer, the agent writes its questions and stops.
  - The "On-demand skills" section no longer lists `grill-me`, because the rule above names it. The `html-explainer` line now covers plans, audits, reviews, reports, and contracts.
- **1.4.2**
  - Changes four lines of the core policy. The closing report now names what needs the user's decision. An agent must not be the only verifier of its own work. A slice handoff names the model and effort from the plan. The `html-explainer` line covers plans, audits, reviews, reports, and comparisons.
  - The platform files now start with the plain line `Harness release 1.4.2.`, so an agent can state its release.
- **1.4.1**
  - Renames the skill `render-deploy` to `render-rules` in the core policy.
- **1.4.0**
  - Shortens the core policy from 44 lines to 32. The sections are now: working principles, before changing code, tracer bullets, quality, context and agents, on-demand skills.
  - Removes the "Visual artifacts" section. The Lavish review steps now live in the `html-explainer` skill.
  - Adds the "On-demand skills" section, which names the three skills.
- **1.3.1**
  - Plan execution now applies only to written plans with two or more slices. Without subagents, the stop after each slice overrides tracer step 4.
- **1.3.0**
  - Adds a "Plan execution" section to the core policy. Each plan slice runs in a fresh subagent session with a handoff note. Slices run in parallel only when they touch separate files and are independent. Without subagents, the agent stops after each slice and gives a handoff prompt.
  - Rewords the "Default to one agent" rule so it applies to work that is not a planned slice.
- **1.2.0**
  - Adds a "Visual artifacts" section to the core policy. It covers self-contained HTML reviews with the Lavish CLI and forbids `lavish-axi share` unless the user asks.
  - Adds the `claude/` platform folder (`CLAUDE.md` for Claude Code).
  - Renames the Cursor export from `uma-harness.mdc` to `agentic-harness.mdc`. The release marker now reads "Agentic harness" instead of "Uma harness".
- **1.1.0**
  - Imports the core policy and the three reference documents from the mapped Notion pages.
  - The policy rules are the same as 1.0.0. The title heading is removed, and the reference documents now follow the Notion text.
- **1.0.0**
  - First release, published with `--bootstrap` from local files before Notion was connected.
  - Contains the core policy and three reference documents: first-principles engineering, AI agent system design, and pragmatic engineering with tracer bullets.

## Folder layout

```text
releases/
  README.md                  This file. Maintained by hand.
  <version>/
    README.md                Version, provenance, and digest. Generated.
    release.json             Core policy, reference documents, provenance, digest, creation time.
    codex/AGENTS.md          Policy for Codex.
    claude/CLAUDE.md         Policy for Claude Code (1.2.0 and later).
    antigravity/GEMINI.md    Policy for Antigravity (releases published after 1.6.5).
    cursor/user-rules.md     Policy text for Grok Build (formerly Cursor) global User Rules.
    cursor/*.mdc             Optional Cursor rule-file export.
    generic/instructions.md  Policy for any other agent.
    grok-bot/                Bot description and skill for Grok Bot.
```

Each platform folder also has a short generated `README.md` with the source digest.

## Use a release

Run all commands from the root of the harness repository.

1. Check which release is active on this machine:

   ```sh
   npm run harness -- status
   ```

2. Select a release. Do this after a fresh clone, or to switch versions:

   ```sh
   npm run harness -- activate 1.4.3
   ```

3. Install the active release for each agent you use:

   | Platform file | Install step |
   | --- | --- |
   | `codex/AGENTS.md` | `npm run harness -- install codex` |
   | `claude/CLAUDE.md` | `npm run harness -- install claude` |
   | `antigravity/GEMINI.md` | `npm run harness -- install antigravity`. Works for any release: the installer builds the block from `release.json`, so releases 1.6.5 and earlier need no `antigravity/` folder. |
   | `cursor/user-rules.md` | Manual, for Grok Build. Paste the full file into Cursor → Customize → Rules → User Rules (the app still shows the name Cursor), then run `npm run harness -- confirm cursor-user-rules`. |
   | `cursor/*.mdc` | None. It is an optional project-format export. `npm run harness -- install cursor-files` registers the reference search only. |
   | `generic/instructions.md` | `npm run harness -- install generic` |
   | `grok-bot/` | Manual. Add `bot-description.md` to each Bot profile and the skill to its computer. |

   Grok Build needs the manual User Rules step for global coverage. The `.mdc` file alone does not give it. See [docs/platforms.md](../docs/platforms.md) for all platform details.

4. Verify the installation, then restart MCP and start a fresh agent session:

   ```sh
   npm run harness -- verify codex
   npm run harness -- status
   ```

   A matching file shows the policy is installed. It does not prove the agent follows it. Run the fresh-session checks in [tests/README.md](../tests/README.md).

## Publish a new release

1. Edit the source. Use local files in `knowledge/`, or the mapped Notion pages followed by an import.
2. Preview the snapshot and note its digest:

   ```sh
   npm run harness -- preview
   ```

3. Review the changes. Then publish the next version with that exact digest:

   ```sh
   npm run harness -- publish NEW_VERSION --approve-sha <digest>
   ```

   Add `--bootstrap` only for a release that does not come from a Notion import. A fresh clone with no releases needs it for its first release.

4. Add a row to the [Releases](#releases) table and a [What changed](#what-changed) entry in this file. The CLI does not update this file.
5. Install the new release on each platform. Commit `releases/` after review. The harness never commits or pushes for you.

## Integrity and recovery

- The CLI checks the snapshot digest before activation and retrieval. It rejects a release whose files do not match.
- **Damaged release folder:** restore it from Git.
- **Wrong policy in the latest release:** publish a new patch release, or roll back to an older one:

  ```sh
  npm run harness -- rollback 1.4.2
  ```

  Rollback changes only the active release on this machine. Reinstall each platform afterward, including the manual Cursor and Grok Bot steps.

## Related documentation

- [Root README](../README.md): overview and first-time setup.
- [docs/README.md](../docs/README.md): all commands, versions, backups, and recovery.
- [docs/platforms.md](../docs/platforms.md): per-platform installation and verification.
- [knowledge/README.md](../knowledge/README.md): meaning and editing of the policy source.
