---
kind: plan
title: Harness cost audit
status: complete
updated: 2026-12-15
---
## Release scope

Ship the usage ledger, hygiene checks, generated routing facts, pointer default for new installs, and policy duplication checks. The Claude installer sets the Bash output limit to 8000 and restores the previous value on uninstall. Repo hardening requires explicit invocation and writes only with `--write`.

The planning contract landed in #55. Include the verification grading fix, checked tldraw diagrams, and builder drift detection. Verify with temporary fixtures, type checking, the full test suite, routing checks and both catalogs.

## Parked

Leave prose trims (S4), screenshot hooks (S5), routing proposals (S6), paid evaluations and pointer migration across all 11 projects out of this release. Keep historical plan drafts, local evaluation logs and unfinished digest edits in their original checkouts.
