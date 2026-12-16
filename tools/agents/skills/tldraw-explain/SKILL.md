---
name: tldraw-explain
description: Explain a codebase, architecture, data or control flow, implementation plan, debugging path, or project build as a checked multi-frame tldraw diagram, drawn from the real source files. Use when the user asks to explain, map, or draw how a system works in any repo, or when a text answer would need more than 10 lines of ASCII art. Not for wave-lane progress diagrams of plans (use html_render), Mermaid state machines (statechart), or plan pages (html-explainer).
---

# tldraw-explain

Goal: one clean canvas per question. Every box comes from a file you read. The layout check passes before you reply.

## 1. Read first
- Read the entry points, configs, and the code paths the question names. Note each file path you use.
- Write down facts only. A box or arrow you cannot tie to a file or command output does not go on the canvas.
- Keep the scope to the question. Four frames at most; about 6 to 10 nodes per frame.

## 2. Write a spec
Write `docs/diagrams/<slug>.json` in the repo (or the scratchpad when the user does not want repo files). Copy the shape of `example.json` in this folder:
- `kinds`: the legend. Default: `core` blue (core logic), `tool` green (tools, skills, MCPs), `agent` orange (model routing, agents), `state` violet (storage, state), `gate` red (gates, circuit breakers). Keep it to 5 or fewer.
- `frames`: one concept each, with `id`, `title` (the name you will use in the walkthrough), `dir`, and `nodes`.
  - `dir`: `LR` for pipelines and data flow, `TB` for hierarchies and call stacks, `grid` for an unconnected inventory. One direction per frame.
  - A node: `id`, `label` (2 to 5 words), `sub` (file path or detail, shown smaller in code font), `kind`.
- `edges`: `from`, `to`, `label` (a short verb or payload: `delegates`, `reads config`). Every edge needs a label. Mark a feedback loop with `"back": true` and a `bend` (for example 90 or -90).
- `rows`: frame ids per row, for example `[["a"], ["b", "c"]]`. Keep edges inside frames; explain cross-frame links in the walkthrough.
- Optional `spacing` (`nodeW`, `gapNode`, `gapRank`, `gapFrame`) and `prefix` (shape-id prefix; a rerun with the same prefix replaces the old drawing).

## 3. Check the layout (mandatory)
Run `node <this skill>/scripts/verify.mjs SPEC OUT` (needs Chrome and network for esm.sh; set `CHROME_BIN` for another browser). It lays the spec out in real tldraw, measures every shape, and checks:
- no two nodes closer than 60 px; no two frames closer than 120 px;
- no node clipped by its frame; no clipped frame title;
- no arrow crossing a node; no arrow label touching a node or another label (it tries bends to route around).

It writes `OUT.tldr`, `OUT.png`, and `OUT.check.json`. Exit 1 lists the problems: fix the spec (shorter labels, `rank`, `bend`, spacing, split a frame) and rerun. Then open `OUT.png` with Read and look for anything the check cannot see, such as arrows that run along each other. Keep the `.json` spec and the `.tldr` file; they are the durable artifacts.

## 4. Draw on the live canvas
Find the tldraw tools with ToolSearch `tldraw` and read their live schema first. Never guess tool names.
- tldraw MCP app (tools `exec` and `search`, as in T3 Code): run `node <this skill>/scripts/exec-code.mjs SPEC` and pass its output as `exec`'s `code`. Omit `canvasId` for a new canvas; pass it to redraw. The canvas state comes back on the next turn; its legend line says `Layout check: passed` or lists the problem count. In T3 Code on 2026-12-15 every `exec` failed with no error text, even the tool's own example. If the state says "code execution failed", report it and give the `.tldr` file as the result.
- Official tldraw.com server (`mcp.tldraw.com`, OAuth): it works on tldraw.com files the user has open in the browser. Use its own create and draw tools, follow the spec's coordinates from the `.tldr`, and take its screenshot to recheck.
- No tldraw server: the `.tldr` file is the result. It opens in tldraw.com (File, Open) and the tldraw VS Code extension.

## 5. Reply
1. The canvas link or canvas id, and the `.tldr` path, first.
2. 5 to 8 bullets, one per frame or key path, each starting with the exact frame title from the canvas.
3. The check result: `Layout check: passed, N nodes, M arrows`, and what you looked at in the PNG.

## Never
- Draw from memory or guesses about the code.
- Claim the layout check passed without its output in this turn.
- Use it for a short answer that needs no picture.
