# Shipped

Ship notes for Uma's portfolio site. Newest first. Add an entry only for a significant ship (see "Portfolio ship notes" in `AGENTS.md`). Facts only; no secrets, client names, or family details.

<!-- Format:
## YYYY-MM-DD: what shipped, one line
- Evidence: commit SHA, release tag, URL, or test output path
- Portfolio impact: which claim on the site changes, or "new item"
- Public: yes, or no and what must stay private
-->

## 2026-12-31: release 1.11.0 "a definite end"
- Evidence: pull request https://github.com/yeruvamaheswar/Agent-Harness-by-Uma/pull/69, merged as bf93f62; 1660 of 1660 tests passed; in 8 sample messages per version, the old rules ended with a question or offer 8 times, the new rules 0 times.
- Portfolio impact: the current release moves from 1.10.0 to 1.11.0. Agents work to a stated finish line, ask for approvals once, and end with a fixed "finished" or "open" line. 11 harness skills, from 12.
- Public: yes. The plan pages and run state stay private.

## 2026-12-31: release 1.10.0 "delete first"
- Evidence: pull request https://github.com/yeruvamaheswar/Agent-Harness-by-Uma/pull/67 (branch `harness/lean-integration`); merged as 28e1b78; "Harness checks" passed 1660 of 1660 on its final commit 1dd8a2d; `tests/recovery-live.test.ts` took 84.2 s before and 58.7 s after (30% less), with the same 96 test names.
- Portfolio impact: the current release moves from 1.9.0 to 1.10.0. 12 harness skills, from 14. One CI run per commit, from two. A core policy of 6,982 bytes with new rules for tests, shift-left checks, time limits and plain English. An OPTIMIZE mode for measured speed-ups.
- Public: yes. The plan pages and run state stay private.

## 2026-12-13: release 1.7.0 "unhobble the harness" (merge pending)
- Evidence: pull request https://github.com/yeruvamaheswar/Agent-Harness-by-Uma/pull/51 (branch `harness/release-1.7.0-unhobble`, head a2e06fe, which includes the merged #49); `npm test` passed 1539 of 1539 on 2026-12-13; installed locally since 2026-12-10.
- Portfolio impact: the current release moves from 1.6.6 to 1.7.0. Agents ask less and decide reversible choices themselves, children run in parallel automatically only for disjoint work, and one routing table routes work across Claude, Codex, Antigravity and Grok Build with cross-provider review.
- Public: yes, once the public repo is refreshed for 1.7.0. The plan pages and run state stay private.

## 2026-11-06: production readiness pass: one skill source, rebuilt explainer, rewritten README (merge pending)
- Evidence: branch `harness/production-readiness`, pull request https://github.com/yeruvamaheswar/Agent-Harness-by-Uma/pull/10 ("Harness checks" passed on 6af0139); gates in `docs/audits/production-readiness-audit.md` (616 of 616 tests pass with 0 skipped in a clean clone; `skills catalog --check` ok; the explainer check passes 60 of 60 at five widths in light and dark; gitleaks clean over all remote branches plus `HEAD`).
- Portfolio impact: the explainer now shows release 1.5.5, ten skills in a skills explorer, and new plates for orchestration, checkpoint and handoff, and unattended runs (the figure count and hero lead are drafts awaiting the owner). The README is rewritten from verified commands, with real screenshots. A CI check keeps the README, the explainer and `docs/skills.md` in step with the skill folders. The overnight mode, `ae report` and `ae charter` are merged without any commit grant.
- Public: yes. The plan pages, run journals and the mission run folder stay private.
