# Skill reference

`tools/agents/skills/<name>/SKILL.md` is the source for names, descriptions, and invocation rules.
Run `npm run harness -- skills catalog --check` to check this reference and both generated blocks.
Run `npm run harness -- skills catalog --write` to regenerate the README and explainer blocks after updating this reference.
`skills catalog` without a flag checks only; differences exit 1 and name the affected file and skill.
The command uses the repo root (`--root DIR` when supplied); it does not install skills.

Status describes maturity, not proof that a skill follows its instructions in every session.

A skill's description loads into every session of every platform, so `skills install` refuses one over 600 chars, also with `--replace`. A test keeps every skill in `tools/agents/skills/` under that cap.

## autonomous-engineering
Group: Execution
Status: beta
Needs: Node 24 or later, Git, an approved multi-agent-planning plan, and user-granted authority; T3 delegation is optional.
Example: Ask the agent to execute an approved plan autonomously; the engine records state and evidence for each slice.
Result: Slices reach VERIFIED from observed checks, ACCEPTED after manual sign-off, or stop with a recorded reason. The engine refuses unsafe commands.

## continue-work
Group: Execution
Status: beta
Needs: The project's prior plan or handoff, the real checkout, and access to its checks.
Example: Invoke /continue-work in a fresh session to reconstruct the prior trail and compare it with the repository.
Result: A resume point, check results, mismatches, and a proposed next step. It stops before changes until the user confirms.

## drift-check
Group: Quality
Status: beta
Needs: A plan page with an Execution state section, Git, and access to the checks, PRs, and task states that the checkpoint claims.
Example: After a slice reaches VERIFIED or a wave ends, the lead checks changed files against Files: and every claim against tool output.
Result: One `Drift check <UTC time>: clean` or finding line in Execution state; a finding is corrected, reverted, or handed off. md-view.sh warns when a check is missing.

## grill-me
Group: Planning
Status: stable
Needs: A request whose goals, constraints, or decisions need clarification, and a user who can answer essential questions.
Example: Ask the agent to grill you about a feature before building it.
Result: Settled first-slice decisions and requirements with evals in a plan or product contract. It waits for contract approval before building.

## html-explainer
Group: Communication
Status: stable
Needs: A plan, audit, review, report, comparison, or nontrivial build; the page builder needs python3 and shasum.
Example: Ask for a plan; edit plans/<slug>.md, build it with the shared md-view.sh, and check freshness.
Result: A source Markdown page and generated HTML view with progress, evidence, decisions, and unknowns. Without the builder, it writes Markdown and reports the skipped build.

## make-it-verifiable
Group: Quality
Status: beta
Needs: A named change, access to the real artifact, and test or sandbox accounts where needed.
Example: Invoke /make-it-verifiable <change> to plan the checks before code, then say go to authorize the build.
Result: A check plan, then pass, fail, or unknown results with evidence after approval, plus a prompt for an independent second opinion.

## multi-agent-planning
Group: Planning
Status: stable
Needs: Node 24+, Git, the matching autonomous-engineering skill, repository context and host capabilities.
Example: Ask for a plan with verified slices, each assigned an owner, reviewer, model, effort, and acceptance check.
Result: A validated production plan with isolated trials, capability and regression graders, independent review, bounded retries and self-contained handoffs. Execution requires authorization.

## refresh-models
Group: Planning
Status: beta
Needs: The harness repo, T3 `orchestrator_capabilities` or the provider CLIs, and web access to the benchmark pages.
Example: `routing.ts check` prints STALE, or discovery lists a new model; the lead proposes a routing diff and waits for approval.
Result: A dated `routing-table.json` and a regenerated table in `model-tiers.md`, applied only after the user approves the diff, with `npm test` passing.

## render-rules
Group: Platform
Status: stable
Needs: A Render deployment, deploy failure, or render.yaml file to inspect.
Example: Ask the agent to check render.yaml before a Render deployment.
Result: Guidance on port binding, storage, service limits, Linux paths, secrets, health checks, regions, and Blueprint configuration. It does not itself deploy a service.

## repo-harden
Group: Quality
Status: experimental
Needs: A Git repo path; approval before --write, and before any work repo.
Example: Invoke /repo-harden ~/Code/my-app to get the score, the open checks, and proposed slices.
Result: A read-only report of tests, type check, lint, CI, lockfile, secrets, and suppressions; after approval, .agentic-harness/harden/ with report.md, report.json, verify.sh, and a lessons.jsonl ledger.

## subagent-budget
Group: Planning
Status: stable
Needs: The proposed child tasks and the host's model and effort controls, before any children start.
Example: Ask the agent to budget a fan-out before launching research workers.
Result: A bounded child count and explicit model and effort choices under the skill's current launch rules, with one-child escalation after a failed check.

## thread-continuity
Group: Execution
Status: experimental
Needs: T3 Code, Node 24 or later, Git, an approved handoff row, and readable approval provenance. This tracer is not installed; read it by path.
Example: Explicitly name thread-continuity for an approved task handoff to one fresh T3 thread.
Result: Handoff records and checker evidence for matching checkout and approval fields, with one successor writer. A reviewer must confirm recorded fields against T3; the checker cannot prove their authorship.

## tldraw-explain
Group: Quality
Status: beta
Needs: Node 24, Chrome, network access to esm.sh for the layout check; a tldraw MCP server for a live canvas (optional).
Example: Ask the agent to explain how a repo's routing works, or to draw the architecture of a service.
Result: A JSON spec, a `.tldr` file, a PNG, and a passed layout check (no overlaps, labeled arrows), plus a live canvas when a tldraw MCP server is connected, and a short walkthrough per frame.

## verify
Group: Quality
Status: beta
Needs: A built product, its plans/<product>.contract.md, a fresh independent session, and access to the contract's eval methods.
Example: Invoke /verify in a session that did not build the product.
Result: A verification report with coverage, deviations, gaps, and unknowns. It changes no product code or eval definitions and fixes no findings.
