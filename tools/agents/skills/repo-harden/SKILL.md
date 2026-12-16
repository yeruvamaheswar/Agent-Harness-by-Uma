---
name: repo-harden
description: "Scan one repo's tests, type checks, lint, CI, lockfiles, secrets, and suppressions, then propose fixes as slices. Use only when invoked by name: /repo-harden <repo path>."
disable-model-invocation: true
---

# Repo harden

The repo is the text after the command: $ARGUMENTS
If no path is given, ask for it in one sentence. Then stop.

The harness CLI is `node --experimental-strip-types <harness>/src/cli.ts`. `npm run harness --` works from the harness folder.

## Step 1: scan (read-only)

Run `harness harden <repo> --json`. It reads tracked files only and runs no repo code. Do not run the repo's own commands yet.

## Step 2: report

Lead with the score and the checks that are not ok, required first. For each: what it is, what it costs if left, the fix. Use the report's words; do not add checks it did not make.

## Step 3: write the kit (after approval)

Ask once: "Write `.agentic-harness/harden/` (report.md, report.json, verify.sh, lessons.jsonl) in <repo>?" Only after a yes, run `harness harden <repo> --write`. It writes nothing outside that folder. A repo that is not a personal repo in the harness inventory needs the owner's approval and `--allow-work-repo`; ask before a work repo.

## Step 4: propose slices

Turn each open check into one slice with one check that proves it: required checks first, cheapest first. Run `.agentic-harness/harden/verify.sh` once to see which commands fail today, and say so. Do not edit repo code without approval; for 2 or more slices use `multi-agent-planning`.

## Step 5: record lessons

When a slice fixes a failure, append one JSON line to `.agentic-harness/harden/lessons.jsonl`: `{"date":"YYYY-MM-DD","failed":"what failed","check":"the check that now catches it"}`. One object per line, so lessons across repos can be queried together.
