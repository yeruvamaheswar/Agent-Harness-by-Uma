# Optimize loop

Read this file in OPTIMIZE mode before you measure or edit.

## Before you start
- Agree the target, the time limit (default 60 minutes), the exact command to measure, and the checks that must still pass.
- Save a baseline as the median of three runs. Do the load check in step 4 before each run.

## Steps
1. Profile: measure where the time goes (Node's TAP output gives `duration_ms` per test). Change nothing yet.
2. Rank: list the largest step first, at most five. Two slow steps in one file are one slice, not two.
3. Edit: make one change per step. Edits in different files can run in parallel worktrees. Never remove a check, shorten a safety wait, or change the grader.
4. Benchmark: run benchmarks one at a time, never beside another benchmark or test run. First check the load:
   `node -p "require('node:os').loadavg()[0] / require('node:os').cpus().length"`
   Wait when the load is above 0.85. Use the same command as the baseline, and compare the median of three runs. Where `~/.agents/bin/schedule-guard.sh` exists, its lock does the load check too (`acquire harness-bench 60 true`, then `release harness-bench`; exit 2 or 3 means wait).
5. Keep: keep a win only when all checks pass and the same test names ran. Revert and report any lost or slower change. Stop at the target, at the time limit, or when a round gains under 5%.

## Report
Give a result table of at most ten lines:

| Step | Before | After | Kept or reverted |
|---|---|---|---|
| Example | 84.2 s | 58.7 s | Kept |

## Worked example
Command:
```bash
node --experimental-strip-types --test --test-reporter=tap tests/recovery-live.test.ts > "$TMPDIR/run.tap" && grep '^# duration_ms' "$TMPDIR/run.tap"
```

`tests/recovery-live.test.ts` took 84.2 s (median of 86.0, 83.9, 84.2). The largest step was one 62.4 s test that ran independent scenarios and probes in series. They now overlap, at most three or four at a time, each in its own folder; steps that share evidence stay in series.

Result: 58.7 s, 30% less, with the same 96 test names. A cache of a Git check gave 53.3 s, but the review found that one failed Git call could mark all sibling rows as safe, so it was reverted. Lesson: a faster result with a weaker check is not a win.
