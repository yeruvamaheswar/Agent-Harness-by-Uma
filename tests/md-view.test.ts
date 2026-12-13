import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const script = resolve("tools/agents/bin/md-view.sh");

function build(name: string, content: string, args: string[] = []) {
  const dir = mkdtempSync(join(tmpdir(), "md-view-"));
  const file = join(dir, name);
  writeFileSync(file, content);
  const r = spawnSync("bash", [script, ...args, file], { encoding: "utf8" });
  const warns = r.stderr.split("\n").filter((l) => l.startsWith("warn: "));
  return { r, file, warns, html: file.replace(/\.md$/, ".html") };
}

const head = "---\nkind: plan\ntitle: T\nstatus: active\nupdated: 2026-10-14\n---\nIntent: x\n\n";

const good = `${head}## Requirements
| ID | Requirement | Source |
|---|---|---|
| REQ-1 | Timers | Uma |
| REQ-2 | Start and stop | Uma |
| REQ-3 | Correct a time | Uma |
| REQ-4 | Log a bottle | Uma |
| NOT-1 | No charts | Uma |

## Evals
| ID | REQ | Check | Method | Result |
|---|---|---|---|---|
| EVAL-1 | REQ-1, REQ-2 | Timers run | unit | not run |
| EVAL-2 | REQ-3 | Edit works | unit | not run |
| EVAL-3 | REQ-4 | Bottle saved | browser | not run |
| EVAL-4 | NOT-1 | No chart route | integration | not run |

## Infrastructure
| Resource | Defined in | Applied by | Secrets |
|---|---|---|---|
| Hosting | \`vercel.json\` | git push | none |

## Observability
| Signal | Seen in | Eval |
|---|---|---|
| Errors | error table | EVAL-4 |

## Slices
### Slice 1: timer
- Covers: REQ-1, REQ-2
- Model: Claude (sonnet/medium)
- Depends on: none
- Files: a.ts

### Slice 2: edit and bottle
- Covers: REQ-3, REQ-4
- Model: Claude (sonnet/medium)
- Depends on: slice 1
- Files: b.ts
`;

test("a complete contract builds with no warning and is fresh", () => {
  const b = build("ok.contract.md", good);
  assert.equal(b.r.status, 0);
  assert.ok(existsSync(b.html));
  assert.deepEqual(b.warns, []);
  const c = spawnSync("bash", [script, "--check", b.file], { encoding: "utf8" });
  assert.equal(c.status, 0);
  assert.match(c.stdout, /^fresh/);
});

const faulty = `${head}## Requirements
| ID | Requirement | Source |
|---|---|---|
| REQ-1 | One | Uma |
| REQ-3 | Three | Uma |
| NOT-1 | No charts | Uma |

## Evals
| ID | REQ | Check | Method | Result |
|---|---|---|---|---|
| EVAL-1 | REQ-1 | c | unit | not run |
| EVAL-4 | | c | unit | not run |
| EVAL-5 | REQ-9 | c | unit | not run |

## Infrastructure
| Resource | Defined in | Applied by | Secrets |
|---|---|---|---|
| Database | manual | dashboard | none |

## Observability
| Signal | Seen in | Eval |
|---|---|---|
| Errors | logs | EVAL-99 |

## Slices
### Slice 1: one
- Covers: REQ-1, REQ-8
- Model: m
- Depends on: none
- Files: a

### Slice 2: nocover
- Model: m
- Depends on: none
- Files: a
`;

const expected = [
  "warn: REQ-3: no eval",
  "warn: NOT-1: no eval",
  "warn: EVAL-4: no requirement",
  "warn: EVAL-5: unknown REQ-9",
  "warn: Slice 2: nocover: missing Covers:",
  "warn: Slice 1: one: unknown REQ-8",
  "warn: REQ-3: no slice covers it",
  "warn: infrastructure: Database: no file (manual)",
  "warn: observability: Errors: no eval",
];

test("each contract fault warns once and the build still succeeds", () => {
  const b = build("bad.contract.md", faulty);
  assert.equal(b.r.status, 0);
  assert.ok(existsSync(b.html));
  for (const w of expected) assert.equal(b.warns.filter((l) => l === w).length, 1, w);
  assert.equal(b.warns.length, expected.length, b.warns.join("\n"));
});

test("missing Infrastructure section and Observability rows warn", () => {
  const b = build("min.contract.md", `${head}## Requirements\n| ID | Requirement | Source |\n|---|---|---|\n`);
  assert.equal(b.r.status, 0);
  assert.ok(b.warns.includes("warn: no Infrastructure section"));
  assert.ok(b.warns.includes("warn: no Observability rows"));
});

test("an infrastructure row with the resource none gives no warning", () => {
  const b = build("none.contract.md", good.replace("| Hosting | `vercel.json` | git push | none |", "| none | | | |"));
  assert.deepEqual(b.warns, []);
});

test("a file not named .contract.md gets no contract warning", () => {
  const b = build("plan.md", faulty);
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, []);
});

test("a Slice heading inside a code fence is not linted", () => {
  const b = build("fence.md", `${head}Example:\n\n\`\`\`markdown\n### Slice 1: sample\n- Covers: REQ-1\n\`\`\`\n`);
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, []);
});

test("a Slice outside a fence without Model still warns", () => {
  const b = build("slice.md", `${head}### Slice A: x\n- Depends on: none\n- Files: a\n`);
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, ["warn: Slice A: x: missing Model:"]);
});

function plannerPage(mode: string, body: string) {
  return `---\nkind: plan\ntitle: T\nstatus: active\nupdated: 2026-10-25\nplanner: multi-agent-planning\nmode: ${mode}\n---\n${body}`;
}

function sliceBody(title: string, omit = "", overrides: Record<string, string> = {}) {
  const fields: [string, string][] = [
    ["Goal:", "one result"],
    ["Model:", "Cursor (auto)"],
    ["Review:", "Claude (opus/high)"],
    ["Fallback:", "Codex (gpt-6.1-terra/medium)"],
    ["Wave:", "1 sequential"],
    ["Depends on:", "none"],
    ["Files:", "a.ts"],
    ["Accept:", "the check passes"],
    ["Verify:", "`npm test`"],
    ["State:", "PLANNED"],
    ["Evidence:", "none"],
  ];
  const lines = fields.filter(([k]) => k !== omit).map(([k, v]) => `- ${k} ${overrides[k] ?? v}`);
  return `### ${title}\n${lines.join("\n")}\n`;
}

const cleanPlanner = plannerPage("standard", [
  sliceBody("Slice 1: tracer", "", { "Wave:": "1 sequential", "Files:": "a.ts", "Depends on:": "none" }),
  sliceBody("Slice 2: api", "", { "Wave:": "2 parallel", "Files:": "b.ts", "Depends on:": "slice 1" }),
  sliceBody("Slice 3: ui", "", { "Wave:": "2 parallel", "Files:": "c.ts", "Depends on:": "slice 1" }),
].join("\n"));

test("a planner page with a tracer and two parallel slices warns nothing", () => {
  const b = build("planner.md", cleanPlanner);
  assert.equal(b.r.status, 0);
  assert.ok(existsSync(b.html));
  assert.deepEqual(b.warns, []);
});

test("planner lint warns when a slice lacks a required field", () => {
  for (const field of ["Goal:", "Review:", "Fallback:", "Wave:", "Accept:", "Verify:", "State:", "Evidence:"]) {
    const b = build("miss.md", plannerPage("standard", sliceBody("Slice 2: tag API", field)));
    assert.equal(b.r.status, 0);
    assert.deepEqual(b.warns, [`warn: Slice 2: tag API: missing ${field}`], field);
  }
});

test("planner lint warns when State is not a lifecycle state", () => {
  const b = build("state.md", plannerPage("standard", sliceBody("Slice 1: tracer", "", { "State:": "planned" })));
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, ["warn: Slice 1: tracer: bad State: planned"]);
});

test("planner lint warns when VERIFIED, ACCEPTED, or INTEGRATED has no evidence", () => {
  for (const state of ["VERIFIED", "ACCEPTED", "INTEGRATED"]) {
    for (const [evidence, shown] of [["none", "none"], ["unknown", "unknown"], ["", "empty"]] as [string, string][]) {
      const b = build("evidence.md", plannerPage("standard", sliceBody("Slice 1: tracer", "", { "State:": state, "Evidence:": evidence })));
      assert.equal(b.r.status, 0);
      assert.deepEqual(b.warns, [...(evidence === "" ? ["warn: Slice 1: tracer: empty Evidence:"] : []), `warn: Slice 1: tracer: ${state} Evidence: ${shown}`]);
    }
    const missing = build("evidence-missing.md", plannerPage("standard", sliceBody("Slice 1: tracer", "Evidence:", { "State:": state })));
    assert.equal(missing.r.status, 0);
    assert.deepEqual(missing.warns, [
      "warn: Slice 1: tracer: missing Evidence:",
      `warn: Slice 1: tracer: ${state} Evidence: missing`,
    ]);
  }
});

test("planner lint warns when Review equals Model", () => {
  const b = build("review.md", plannerPage("standard", sliceBody("Slice 1: tracer", "", {
    "Model:": " codex (gpt-6-sol/low)",
    "Review:": "Codex (gpt-6-sol/low)",
  })));
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, ["warn: Slice 1: tracer: Review: equals Model:"]);
});

test("planner lint accepts a named Antigravity model and a named Codex model with an effort", () => {
  const b = build("anti.md", plannerPage("standard", sliceBody("Slice 1: tracer", "", {
    "Model:": "Antigravity (gemini-3.8-flash-low)",
    "Review:": "Codex (gpt-6.1-terra/low)",
    "Fallback:": "Antigravity (gemini-3.8-flash-high)",
  })));
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, []);
});

test("planner lint warns on Codex (auto) in Model, Review, and Fallback, but not on Cursor (auto)", () => {
  for (const field of ["Model:", "Review:", "Fallback:"]) {
    const b = build("codex-auto.md", plannerPage("standard", sliceBody("Slice 1: tracer", "", { [field]: "Codex (auto)" })));
    assert.equal(b.r.status, 0);
    assert.deepEqual(b.warns, [`warn: Slice 1: tracer: Codex (auto) in ${field}; name a model and effort`], field);
  }
  const cursor = build("cursor-auto.md", plannerPage("standard", sliceBody("Slice 1: tracer", "", { "Model:": "Cursor (auto)", "Fallback:": "Cursor (auto)", "Review:": "Claude (opus/high)" })));
  assert.deepEqual(cursor.warns, []);
});

test("planner lint warns when Wave is not a number and a kind", () => {
  const b = build("wave.md", plannerPage("standard", sliceBody("Slice 1: tracer", "", { "Wave:": "2 Parallel" })));
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, ["warn: Slice 1: tracer: Wave: 2 Parallel"]);
});

test("planner lint warns when parallel slices in one wave share a file", () => {
  const dot = " \u00b7 ";
  const pair = (left: string, right: string, rightWave = "2 parallel") => plannerPage("standard", [
    sliceBody("Slice 2: api", "", { "Wave:": "2 parallel", "Files:": left, "Depends on:": "none" }),
    sliceBody("Slice 3: ui", "", { "Wave:": rightWave, "Files:": right, "Depends on:": "none" }),
  ].join("\n"));
  const line = "warn: Slice 2: api, Slice 3: ui: overlap src/a.ts";
  for (const page of [
    pair("`src/a.ts`", "src/a.ts"),
    pair("src/**", "src/a.ts"),
    pair(`src/a.ts${dot}other.ts`, "src/a.ts"),
    pair("src/a.ts, keep.ts", "src/a.ts"),
    pair("src/a.ts", "src/a.ts", "2 sequential"),
  ]) {
    const b = build("overlap.md", page);
    assert.equal(b.r.status, 0);
    assert.deepEqual(b.warns, [line]);
  }
  const sequential = build("overlap-seq.md", pair("src/a.ts", "src/a.ts", "2 sequential").replace("2 parallel", "2 sequential"));
  assert.equal(sequential.r.status, 0);
  assert.deepEqual(sequential.warns, []);
});

test("planner lint warns when a slice depends on a slice in its wave", () => {
  const b = build("deps.md", plannerPage("standard", [
    sliceBody("Slice 2: api", "", { "Wave:": "2 parallel", "Files:": "b.ts", "Depends on:": "none" }),
    sliceBody("Slice 3: ui", "", { "Wave:": "2 parallel", "Files:": "c.ts", "Depends on:": "Slice 2" }),
  ].join("\n")));
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, ["warn: Slice 3: ui: Depends on: slice 2"]);
});

test("planner lint warns when mode is not a known mode", () => {
  const b = build("mode.md", plannerPage("turbo", sliceBody("Slice 1: tracer")));
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, ["warn: mode: turbo"]);
});

test("planner lint warns when quick mode shares a wave", () => {
  const b = build("quick.md", plannerPage("quick", [
    sliceBody("Slice 1: tracer", "", { "Wave:": "1 sequential", "Files:": "a.ts" }),
    sliceBody("Slice 2: api", "", { "Wave:": "2 parallel", "Files:": "b.ts", "Depends on:": "slice 1" }),
    sliceBody("Slice 3: ui", "", { "Wave:": "2 parallel", "Files:": "c.ts", "Depends on:": "slice 1" }),
  ].join("\n")));
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, [
    "warn: mode quick: wave 2",
    "warn: mode quick: Slice 2: api: parallel wave",
    "warn: mode quick: Slice 3: ui: parallel wave",
    "warn: mode quick: 3 slices, expected 1",
  ]);
});

test("planner lint warns on one parallel slice in quick mode", () => {
  const b = build("quick-one.md", plannerPage("quick", sliceBody("Slice 1: fix", "", { "Wave:": "1 parallel" })));
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, ["warn: mode quick: Slice 1: fix: parallel wave"]);
});

test("planner lint warns on two sequential slices in quick mode", () => {
  const b = build("quick-two.md", plannerPage("quick", [
    sliceBody("Slice 1: fix", "", { "Wave:": "1 sequential", "Files:": "a.ts" }),
    sliceBody("Slice 2: more", "", { "Wave:": "2 sequential", "Files:": "b.ts", "Depends on:": "slice 1" }),
  ].join("\n")));
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, ["warn: mode quick: Slice 2: more: expected Wave: 1 sequential", "warn: mode quick: 2 slices, expected 1"]);
});

test("planner lint warns when Grok builds or is the fallback, not when it reviews", () => {
  const bad = build("grok.md", plannerPage("standard", sliceBody("Slice 1: tracer", "", { "Model:": "Grok (default)", "Fallback:": "grok" })));
  assert.equal(bad.r.status, 0);
  assert.deepEqual(bad.warns, ["warn: Slice 1: tracer: Grok in Model:", "warn: Slice 1: tracer: Grok in Fallback:"]);
  const ok = build("grok-review.md", plannerPage("standard", sliceBody("Slice 1: tracer", "", { "Review:": "Grok (default)" })));
  assert.deepEqual(ok.warns, []);
  const gb = build("grok-build.md", plannerPage("standard", sliceBody("Slice 1: tracer", "", { "Model:": "Grok Build (Auto)", "Fallback:": "Grok Build (gemini-4-neon/medium)" })));
  assert.deepEqual(gb.warns, []);
});

test("a page without planner gets no planner warning", () => {
  const b = build("plain.md", `${head}${sliceBody("Slice 1: tracer", "Review:")}`);
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, []);
});

test("a planner fault inside a code fence is not linted", () => {
  const b = build("planner-fence.md", plannerPage("standard", `${sliceBody("Slice 1: tracer")}
\`\`\`markdown
### Slice 9: bad
- Model: antigravity
- Review: antigravity
- Fallback: antigravity
- Wave: no
- State: VERIFIED
- Evidence: none
- Files: a.ts
- Depends on: slice 1
\`\`\`
`));
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, []);
});

test("planner lint runs on a quoted planner value and warns when mode is missing", () => {
  const page = `---\nkind: plan\ntitle: T\nstatus: active\nupdated: 2026-10-25\nplanner: "multi-agent-planning"\n---\n${sliceBody("Slice 1: tracer", "Review:")}`;
  const b = build("quoted.md", page);
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, ["warn: Slice 1: tracer: missing Review:", "warn: missing mode:"]);
});

test("planner lint reads slices N and M in Depends on", () => {
  const b = build("deps-and.md", plannerPage("standard", [
    sliceBody("Slice 2: api", "", { "Wave:": "2 parallel", "Files:": "b.ts", "Depends on:": "none" }),
    sliceBody("Slice 3: ui", "", { "Wave:": "2 parallel", "Files:": "c.ts", "Depends on:": "none" }),
    sliceBody("Slice 4: glue", "", { "Wave:": "2 parallel", "Files:": "d.ts", "Depends on:": "slices 2 and 3" }),
  ].join("\n")));
  assert.deepEqual(b.warns, ["warn: Slice 4: glue: Depends on: slice 2", "warn: Slice 4: glue: Depends on: slice 3"]);
});

test("planner lint wants Wave 1 sequential in quick mode", () => {
  const b = build("quick-int.md", plannerPage("quick", sliceBody("Slice 1: fix", "", { "Wave:": "1 integration" })));
  assert.deepEqual(b.warns, ["warn: mode quick: Slice 1: fix: expected Wave: 1 sequential"]);
});

test("planner lint wants only the architecture review in wave 2 of deep mode", () => {
  const slices = (second: string) => plannerPage("deep", [
    sliceBody("Slice 1: tracer", "", { "Wave:": "1 sequential", "Files:": "a.ts" }),
    sliceBody("Slice 2: review", "", { "Wave:": second, "Files:": "docs/review.md", "Depends on:": "slice 1" }),
    sliceBody("Slice 3: api", "", { "Wave:": "3 parallel", "Files:": "b.ts", "Depends on:": "slice 2" }),
  ].join("\n"));
  assert.deepEqual(build("deep-ok.md", slices("2 sequential")).warns, []);
  assert.deepEqual(build("deep-bad.md", slices("2 parallel")).warns, ["warn: mode deep: wave 2 must hold only the architecture-review slice, sequential"]);
});

test("planner lint normalizes owned paths like the graders", () => {
  const pair = (left: string, right: string) => plannerPage("standard", [
    sliceBody("Slice 2: api", "", { "Wave:": "2 parallel", "Files:": left, "Depends on:": "none" }),
    sliceBody("Slice 3: ui", "", { "Wave:": "2 parallel", "Files:": right, "Depends on:": "none" }),
  ].join("\n"));
  assert.deepEqual(build("dot.md", pair("src/b.ts", "./src/b.ts")).warns, ["warn: Slice 2: api, Slice 3: ui: overlap src/b.ts"]);
  assert.deepEqual(build("comma.md", pair("src/x.ts,src/c.ts", "src/c.ts")).warns, ["warn: Slice 2: api, Slice 3: ui: overlap src/c.ts"]);
  assert.deepEqual(build("dotdir.md", pair("server/./", "server/routes.js")).warns, ["warn: Slice 2: api, Slice 3: ui: overlap server/routes.js"]);
  assert.deepEqual(build("outside.md", pair("../x.ts", "c.ts")).warns, ["warn: Slice 2: api: Files: ../x.ts is outside the repo", "warn: Slice 2: api: Files: owns no path"]);
  assert.deepEqual(build("stars.md", pair("**", "c.ts")).warns, ["warn: Slice 2: api: Files: owns no path"]);
});

test("planner lint warns on a blank or repeated required field", () => {
  const blank = build("blank.md", plannerPage("standard", sliceBody("Slice 1: tracer", "", { "Verify:": "" })));
  assert.deepEqual(blank.warns, ["warn: Slice 1: tracer: empty Verify:"]);
  const twice = build("twice.md", plannerPage("standard", sliceBody("Slice 1: tracer").replace("- State: PLANNED", "- State: PLANNED\n- State: VERIFIED")));
  assert.deepEqual(twice.warns, ["warn: Slice 1: tracer: State: appears 2 times"]);
});

test("planner lint still runs on pages with the old planner name", () => {
  const page = `---\nkind: plan\ntitle: T\nstatus: active\nupdated: 2026-10-25\nplanner: multi-agent-slice-planner\nmode: standard\n---\n${sliceBody("Slice 1: tracer", "Review:")}`;
  assert.deepEqual(build("legacy.md", page).warns, ["warn: Slice 1: tracer: missing Review:"]);
});

test("L1 warns once for cross-wave overlap, but not for dependency chains", () => {
  const page = (deps: string, wave = "3 parallel") => plannerPage("sprint", [
    sliceBody("Slice 1: tracer", "", { "Files:": "tracer.ts" }),
    sliceBody("Slice 2: api", "", { "Wave:": "2 parallel", "Files:": "src/**, src/a.ts", "Depends on:": "slice 1" }),
    sliceBody("Slice 3: bridge", "", { "Wave:": "2 sequential", "Files:": "bridge.ts", "Depends on:": "slice 2" }),
    sliceBody("Slice 4: ui", "", { "Wave:": wave, "Files:": "src/a.ts, src/a.ts", "Depends on:": deps }),
  ].join("\n"));
  const overlap = build("cross-wave.md", page("slice 1"));
  assert.equal(overlap.r.status, 0);
  assert.deepEqual(overlap.warns, [
    "warn: Slice 3: bridge: Depends on: slice 2",
    "warn: Slice 2: api, Slice 4: ui: overlap src/a.ts",
  ]);
  for (const deps of ["slice 2", "slice 3"]) {
    assert.deepEqual(build("chain.md", page(deps)).warns, ["warn: Slice 3: bridge: Depends on: slice 2"]);
  }
  assert.deepEqual(build("cross-sequential.md", page("slice 1", "3 sequential")).warns, [
    "warn: Slice 3: bridge: Depends on: slice 2",
  ]);
});

test("L1 keeps same-wave dependency warnings without overlap on a chain", () => {
  const b = build("same-chain.md", plannerPage("standard", [
    sliceBody("Slice 1: tracer", "", { "Files:": "tracer.ts" }),
    sliceBody("Slice 2: api", "", { "Wave:": "2 parallel", "Depends on:": "slice 1" }),
    sliceBody("Slice 3: ui", "", { "Wave:": "2 parallel", "Depends on:": "slice 2" }),
  ].join("\n")));
  assert.deepEqual(b.warns, ["warn: Slice 3: ui: Depends on: slice 2"]);
});

test("L2 requires transitive tracer reach in standard, sprint, and deep modes", () => {
  for (const mode of ["standard", "sprint", "deep"]) {
    const b = build("tracer-reach.md", plannerPage(mode, [
      sliceBody("Slice 1: tracer", "", { "Files:": "tracer.ts" }),
      sliceBody("Slice 2: review", "", { "Wave:": "2 sequential", "Files:": "review.md", "Depends on:": "none" }),
      sliceBody("Slice 3: api", "", { "Wave:": "3 parallel", "Files:": "api.ts", "Depends on:": "slice 2" }),
      sliceBody("Slice 4: ui", "", { "Wave:": "4 parallel", "Files:": "ui.ts", "Depends on:": "slice 3" }),
    ].join("\n")));
    assert.equal(b.r.status, 0);
    assert.deepEqual(b.warns, [
      "warn: Slice 2: review: does not reach tracer slice 1",
      "warn: Slice 3: api: does not reach tracer slice 1",
      "warn: Slice 4: ui: does not reach tracer slice 1",
    ], mode);
  }
});

test("L3 requires deep slices to reach the architecture review transitively", () => {
  const page = (deps: string) => plannerPage("deep", [
    sliceBody("Slice 1: tracer", "", { "Files:": "tracer.ts" }),
    sliceBody("Slice 2: review", "", { "Wave:": "2 sequential", "Files:": "review.md", "Depends on:": "slice 1" }),
    sliceBody("Slice 3: api", "", { "Wave:": "3 parallel", "Files:": "api.ts", "Depends on:": deps }),
    sliceBody("Slice 4: ui", "", { "Wave:": "4 parallel", "Files:": "ui.ts", "Depends on:": "slice 3" }),
  ].join("\n"));
  assert.deepEqual(build("deep-reach.md", page("slice 2")).warns, []);
  assert.deepEqual(build("deep-bypass.md", page("slice 1")).warns, [
    "warn: Slice 3: api: does not reach architecture-review slice 2",
    "warn: Slice 4: ui: does not reach architecture-review slice 2",
  ]);
});

test("L4 warns on later-wave dependencies and dependency walks terminate on cycles", () => {
  const b = build("later-wave.md", plannerPage("sprint", [
    sliceBody("Slice 1: tracer", "", { "Files:": "tracer.ts" }),
    sliceBody("Slice 2: api", "", { "Wave:": "2 parallel", "Files:": "api.ts", "Depends on:": "slices 1 and 3" }),
    sliceBody("Slice 3: ui", "", { "Wave:": "3 parallel", "Files:": "ui.ts", "Depends on:": "slice 2" }),
    sliceBody("Slice 4: loop", "", { "Wave:": "4 parallel", "Files:": "loop.ts", "Depends on:": "slice 4" }),
  ].join("\n")));
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, [
    "warn: Slice 2: api: Depends on: slice 3 is in a later wave",
    "warn: Slice 4: loop: Depends on: slice 4",
    "warn: Slice 4: loop: does not reach tracer slice 1",
  ]);
});

function embeddedMarkdown(file: string) {
  const html = readFileSync(file, "utf8");
  const match = html.match(/<script[^>]*id="src"[^>]*>([\s\S]*?)<\/script>/);
  assert.ok(match, "embedded Markdown exists");
  return match[1];
}

test("Ready now lists the plan-only tracer without changing the source or freshness", () => {
  const source = `${cleanPlanner}\n## Waves\n- Wave 1: tracer\n\n## Usage\n- bounded\n`;
  const b = build("ready.md", source);
  assert.equal(b.r.status, 0, b.r.stderr);
  const md = embeddedMarkdown(b.html);
  assert.match(md, /### Ready now\n- Slice 1: tracer \(wave 1 sequential\)\n\n## Usage/);
  assert.equal(readFileSync(b.file, "utf8"), source);
  const check = spawnSync("bash", [script, "--check", b.file], { encoding: "utf8" });
  assert.equal(check.status, 0);
  assert.match(check.stdout, /^fresh/);
});

test("Ready now follows T1 dependencies across waves while another slice runs", () => {
  const body = [
    sliceBody("Slice 1: tracer", "", { "Wave:": "1 parallel", "State:": "VERIFIED", "Evidence:": "check passed" }),
    sliceBody("Slice 2: busy", "", { "Wave:": "1 parallel", "State:": "IN_PROGRESS" }),
    sliceBody("Slice 3: settled", "", { "Wave:": "1 parallel", "State:": "VERIFIED", "Evidence:": "check passed" }),
    sliceBody("Slice 4: next", "", { "Wave:": "2 parallel", "Depends on:": "slices 1 and 3" }),
    "## Waves\n- Wave labels\n",
  ].join("\n");
  const b = build("t1.md", plannerPage("sprint", body));
  assert.equal(b.r.status, 0, b.r.stderr);
  assert.equal(embeddedMarkdown(b.html).split("### Ready now\n")[1].trim(), "- Slice 4: next (wave 2 parallel)");
});

test("Ready now prints none for unsettled or unknown dependencies and ignores fenced slices", () => {
  const source = plannerPage("sprint", [
    sliceBody("Slice 1: busy", "", { "State:": "IN_PROGRESS" }),
    sliceBody("Slice 2: waiting", "", { "Depends on:": "slice 1" }),
    sliceBody("Slice 3: unknown", "", { "Depends on:": "slice 99" }),
    sliceBody("Slice 4: no number", "", { "Depends on:": "external approval" }),
    "~~~markdown\n" + sliceBody("Slice 99: example", "", { "State:": "VERIFIED", "Evidence:": "example" }) + "~~~\n",
    "```markdown\n" + sliceBody("Slice 5: example") + "```\n",
    "## Waves\n- labels\n",
  ].join("\n"));
  const b = build("none-ready.md", source);
  assert.equal(b.r.status, 0, b.r.stderr);
  assert.equal(embeddedMarkdown(b.html).split("### Ready now\n")[1].trim(), "- none");
});

test("Ready now accepts settled states, READY slices, and the legacy planner name", () => {
  const source = plannerPage("sprint", [
    sliceBody("Slice 1: accepted", "", { "State:": "ACCEPTED", "Evidence:": "approved" }),
    sliceBody("Slice 2: integrated", "", { "State:": "INTEGRATED", "Evidence:": "merged" }),
    sliceBody("Slice 3: ready", "", { "State:": "READY", "Wave:": "2 parallel", "Depends on:": "slices 1 & 2" }),
    "## Waves\n- labels\n",
  ].join("\n")).replace("planner: multi-agent-planning", "planner: multi-agent-slice-planner");
  const b = build("legacy-ready.md", source);
  assert.equal(b.r.status, 0, b.r.stderr);
  assert.equal(embeddedMarkdown(b.html).split("### Ready now\n")[1].trim(), "- Slice 3: ready (wave 2 parallel)");
});

test("Ready now preserves an existing list and requires a planner and Waves section", () => {
  for (const source of [
    `${cleanPlanner}\n## Waves\n### Ready now\n- owner supplied\n`,
    cleanPlanner,
    `${head}## Waves\n- ordinary page\n`,
  ]) {
    const b = build("unchanged-ready.md", source);
    assert.equal(b.r.status, 0, b.r.stderr);
    assert.equal(embeddedMarkdown(b.html), source);
  }
});

// Model rules: omitted models, Codex limit, one reason per row, policy section and results table.
function modelPage(opts: { existing?: string; policy?: boolean; results?: string | null; table?: string; reasons?: string } = {}) {
  const existing = opts.existing ?? "- Omitted models: none reported\n- Codex limit: unknown\n";
  const table = opts.table ?? "| 1 | x | Codex | gpt-6.1-terra | medium | Claude (opus/high) | Claude (opus/high) |\n";
  const reasons = opts.reasons ?? "- Slice 1: a clear spec is Codex volume work.\n";
  const results = opts.results === undefined
    ? "| Slice | Model | Effort | Result | Evidence |\n|---|---|---|---|---|\n| 1 | gpt-6.1-terra | medium | not run | none |\n"
    : opts.results;
  return plannerPage("quick", [
    "## Existing state\n" + existing,
    opts.policy === false ? "" : "## Model selection policy\n- Cheapest listed model at or above the slice size.\n",
    "## Model assignment\n| Slice | Goal | Agent | Model | Effort | Reviewer | Fallback |\n|---|---|---|---|---|---|---|\n" + table + "\n" + reasons,
    "## Slices\n" + sliceBody("Slice 1: only"),
    results === null ? "" : "## Model results\n" + results,
  ].join("\n"));
}

test("model rules: a complete plan page warns nothing", () => {
  const b = build("model.md", modelPage());
  assert.equal(b.r.status, 0);
  assert.deepEqual(b.warns, []);
});

test("model rules: omitted models need a search and a result, and none reported is enough", () => {
  const miss = build("m1.md", modelPage({ existing: "- Codex limit: unknown\n" }));
  assert.deepEqual(miss.warns, ["warn: Existing state: missing Omitted models: line"]);
  const bare = build("m2.md", modelPage({ existing: "- Omitted models: Claude 10 omitted\n- Codex limit: unknown\n" }));
  assert.deepEqual(bare.warns, ["warn: Existing state: Omitted models: Claude 10 omitted: expected <provider> <N> omitted; searched <terms>; found <ids or none>"]);
  const ok = build("m3.md", modelPage({ existing: "- Omitted models: Claude 10 omitted; searched opus, fable; found none\n- Omitted models: none reported\n- Codex limit: unknown\n" }));
  assert.deepEqual(ok.warns, []);
});

test("model rules: a Codex row needs a Codex limit line above the table, and unknown counts", () => {
  const miss = build("c1.md", modelPage({ existing: "- Omitted models: none reported\n" }));
  assert.deepEqual(miss.warns, ["warn: Model assignment: Codex row without a Codex limit: line before it"]);
  const empty = build("c2.md", modelPage({ existing: "- Omitted models: none reported\n- Codex limit:\n" }));
  assert.deepEqual(empty.warns, ["warn: Model assignment: Codex row without a Codex limit: line before it"]);
  const noCodex = build("c3.md", modelPage({
    existing: "- Omitted models: none reported\n",
    table: "| 1 | x | Claude | sonnet | medium | Claude (opus/high) | Claude (opus/high, fresh session) |\n",
  }));
  assert.deepEqual(noCodex.warns, []);
  const fallbackOnly = build("c4.md", modelPage({
    existing: "- Omitted models: none reported\n",
    table: "| 1 | x | Claude | sonnet | medium | Claude (opus/high) | Codex (gpt-6.1-terra/medium) |\n",
  }));
  assert.deepEqual(fallbackOnly.warns, ["warn: Model assignment: Codex row without a Codex limit: line before it"]);
});

test("model rules: each assignment row needs exactly one reason", () => {
  const two = "| 1 | x | Claude | sonnet | medium | Claude (opus/high) | Claude (opus/high, fresh session) |\n| 2 | y | Claude | sonnet | medium | Claude (opus/high) | Claude (opus/high, fresh session) |\n";
  const none = build("r1.md", modelPage({ table: two, reasons: "- Slice 1: ok\n" }));
  assert.ok(none.warns.includes("warn: Model assignment: slice 2: no reason"));
  const dup = build("r2.md", modelPage({ reasons: "- Slice 1: one\n- Slice 1: two\n" }));
  assert.deepEqual(dup.warns, ["warn: Model assignment: slice 1: 2 reasons, expected 1"]);
  const empty = build("r3.md", modelPage({ reasons: "- Slice 1:\n" }));
  assert.deepEqual(empty.warns, ["warn: Model assignment: slice 1: empty reason"]);
  const stray = build("r4.md", modelPage({ reasons: "- Slice 1: ok\n- Slice 7: stray\n" }));
  assert.deepEqual(stray.warns, ["warn: Model assignment: reason for slice 7 has no row"]);
});

test("model rules: the policy section and the results table are required", () => {
  const noPolicy = build("p1.md", modelPage({ policy: false }));
  assert.deepEqual(noPolicy.warns, ["warn: missing ## Model selection policy section"]);
  const noResults = build("p2.md", modelPage({ results: null }));
  assert.deepEqual(noResults.warns, ["warn: missing ## Model results section"]);
  const badHead = build("p3.md", modelPage({ results: "| Slice | Model |\n|---|---|\n| 1 | x |\n" }));
  assert.deepEqual(badHead.warns, ["warn: Model results: header must be | Slice | Model | Effort | Result | Evidence | with a delimiter row"]);
  const noRow = build("p4.md", modelPage({ results: "| Slice | Model | Effort | Result | Evidence |\n|---|---|---|---|---|\n" }));
  assert.deepEqual(noRow.warns, ["warn: Model results: no row for slice 1"]);
  const blank = build("p5.md", modelPage({ results: "| Slice | Model | Effort | Result | Evidence |\n|---|---|---|---|---|\n| 1 | x | low | | |\n" }));
  assert.deepEqual(blank.warns, ["warn: Model results: slice 1: empty cell"]);
});

test("model rules: fragments without Slices or Model assignment are not checked", () => {
  const b = build("frag.md", plannerPage("quick", sliceBody("Slice 1: only")));
  assert.deepEqual(b.warns, []);
});

test("model rules: review fixes keep the checks on indented tables and without outer pipes", () => {
  const indented = build("f1.md", modelPage({
    existing: "- Omitted models: none reported\n",
    table: "  | 1 | x | Codex | gpt-6.1-terra | medium | Claude (opus/high) | Claude (opus/high) |\n",
    reasons: "",
  }));
  assert.deepEqual(indented.warns, [
    "warn: Model assignment: slice 1: no reason",
    "warn: Model assignment: Codex row without a Codex limit: line before it",
  ]);
  const plain = build("f2.md", modelPage({
    existing: "- Omitted models: none reported\n",
    table: "1 | x | Codex | gpt-6.1-terra | medium | Claude (opus/high) | Claude (opus/high)\n",
    reasons: "",
  }));
  assert.ok(plain.warns.includes("warn: Model assignment: slice 1: no reason"));
});

test("model rules: omitted models need a provider, a count, search terms, and a result", () => {
  for (const bad of ["Claude 10 omitted; searched; found", "searched opus; found none", "Claude 10 omitted; searched opus; found", "none, actually Claude 10 omitted"]) {
    const b = build("o.md", modelPage({ existing: `- Omitted models: ${bad}\n- Codex limit: unknown\n` }));
    assert.equal(b.warns.length, 1, bad);
    assert.match(b.warns[0], /Omitted models: .*expected <provider> <N> omitted/);
  }
});

test("model rules: the Codex limit line must sit in Existing state, not in another section", () => {
  const page = modelPage({ existing: "- Omitted models: none reported\n" })
    .replace("## Model selection policy\n", "## Model selection policy\n- Codex limit: unknown\n");
  const b = build("c9.md", page);
  assert.deepEqual(b.warns, ["warn: Model assignment: Codex row without a Codex limit: line before it"]);
});

test("model rules: results map one to one onto assignment rows", () => {
  const head = "| Slice | Model | Effort | Result | Evidence |\n|---|---|---|---|---|\n";
  const dup = build("t1.md", modelPage({ results: head + "| 1 | m | low | not run | none |\n| 1 | m | low | not run | none |\n" }));
  assert.deepEqual(dup.warns, ["warn: Model results: slice 1: duplicate row"]);
  const extra = build("t2.md", modelPage({ results: head + "| 1 | m | low | not run | none |\n| 9 | m | low | not run | none |\n" }));
  assert.deepEqual(extra.warns, ["warn: Model results: slice 9 has no assignment row"]);
  const blankModel = build("t3.md", modelPage({ results: head + "| 1 | | | not run | none |\n" }));
  assert.deepEqual(blankModel.warns, ["warn: Model results: slice 1: empty cell"]);
  const noDelim = build("t4.md", modelPage({ results: "| Slice | Model | Effort | Result | Evidence |\n| 1 | m | low | not run | none |\n" }));
  assert.deepEqual(noDelim.warns, ["warn: Model results: header must be | Slice | Model | Effort | Result | Evidence | with a delimiter row"]);
});

test("model rules: Codex in the Goal column is not a Codex row", () => {
  const b = build("g.md", modelPage({
    existing: "- Omitted models: none reported\n",
    table: "| 1 | Update Codex documentation | Claude | sonnet | medium | Claude (opus/high) | Claude (opus/high, fresh session) |\n",
  }));
  assert.deepEqual(b.warns, []);
});

test("model rules: a reason may continue on an indented line", () => {
  const b = build("cont.md", modelPage({ reasons: "- Slice 1:\n  a clear spec is Codex volume work.\n" }));
  assert.deepEqual(b.warns, []);
});

// Drift check rule (drift-check skill): a dated Execution state line on or after 2026-12-06
// that marks a slice VERIFIED or ACCEPTED, or a wave done, needs a later "Drift check" line.
const exec = (lines: string) => `---\nkind: plan\ntitle: T\n---\n## Execution state\n${lines}`;

test("drift check: a VERIFIED slice and a finished wave each need a later Drift check line", () => {
  const b = build("d1.md", exec(
    "- 2026-12-06T10:00:00Z: Slice 1 VERIFIED. npm test 10/10.\n" +
    "- 2026-12-06T11:00:00Z: Slice 2 ACCEPTED by Uma. Wave 1 done.\n",
  ));
  assert.deepEqual(b.warns, [
    "warn: Execution state: no Drift check line after: 2026-12-06T10:00:00Z: Slice 1 VERIFIED. npm test 10/10.",
    "warn: Execution state: no Drift check line after: 2026-12-06T11:00:00Z: Slice 2 ACCEPTED by Uma. Wave 1 done.",
  ]);
});

test("drift check: a later Drift check line clears every earlier trigger", () => {
  const b = build("d2.md", exec(
    "- 2026-12-06T10:00:00Z: Slice 1 VERIFIED.\n" +
    "- Slice 2 VERIFIED.\n" +
    "- Drift check 2026-12-06T10:05:00Z: clean\n" +
    "- 2026-12-06T12:00:00Z: Wave 2 finished.\n" +
    "- Drift check 2026-12-06T12:03:00Z: finding — slice 3 test count unread — reran npm test\n",
  ));
  assert.deepEqual(b.warns, []);
});

test("drift check: an undated line inherits the last date; a line after a check still needs one", () => {
  const b = build("d3.md", exec(
    "- 2026-12-07: Slice 1 VERIFIED.\n" +
    "- Drift check 2026-12-07T09:00:00Z: clean\n" +
    "- Slice 2: VERIFIED by the lead.\n",
  ));
  assert.deepEqual(b.warns, ["warn: Execution state: no Drift check line after: Slice 2: VERIFIED by the lead."]);
});

test("drift check: plans written before 2026-12-06 get no new warnings", () => {
  const b = build("d4.md", exec(
    "- Slice 0 VERIFIED (no date yet).\n" +
    "- 2026-12-05T07:05:58Z: Slice 2 VERIFIED. Wave 3 done.\n" +
    "- Slice 5: VERIFIED by the lead.\n",
  ));
  assert.deepEqual(b.warns, []);
});

test("drift check: lines outside Execution state and inside fences do not count", () => {
  const b = build("d5.md", "---\nkind: plan\n---\n## Notes\n- 2026-12-08: Slice 1 VERIFIED.\n\n## Execution state\n```\n- 2026-12-08: Slice 2 VERIFIED.\n```\n- 2026-12-08: Slice 3 IN_PROGRESS.\n");
  assert.deepEqual(b.warns, []);
});

test("drift check: only a line that starts with Drift check clears; 'completed' and negations are read right", () => {
  const b = build("d6.md", exec(
    "- 2026-12-06T09:00:00Z: Slice 0 VERIFIED.\n" +
    "- 2026-12-06T10:00:00Z: Slice 1 VERIFIED (drift check pending).\n" +
    "- 2026-12-06T11:00:00Z: Slice 2 is not VERIFIED yet.\n" +
    "- 2026-12-06T12:00:00Z: Wave 2 completed.\n",
  ));
  assert.deepEqual(b.warns, [
    "warn: Execution state: no Drift check line after: 2026-12-06T09:00:00Z: Slice 0 VERIFIED.",
    "warn: Execution state: no Drift check line after: 2026-12-06T10:00:00Z: Slice 1 VERIFIED (drift check pending).",
    "warn: Execution state: no Drift check line after: 2026-12-06T12:00:00Z: Wave 2 completed.",
  ]);
  const c = build("d7.md", exec(
    "- 2026-12-06T09:00:00Z: Slice 0 VERIFIED.\n" +
    "- 2026-12-06T09:05:00Z: Drift check 09:05:00Z: clean\n",
  ));
  assert.deepEqual(c.warns, []);
});
