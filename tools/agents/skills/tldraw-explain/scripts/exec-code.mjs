#!/usr/bin/env node
// Print the code to pass to the tldraw MCP `exec` tool for a diagram spec.
// Usage: node exec-code.mjs SPEC.json > exec.js
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const specPath = process.argv[2]
if (!specPath) {
  console.error('usage: node exec-code.mjs SPEC.json')
  process.exit(2)
}
const here = dirname(fileURLToPath(import.meta.url))
const spec = JSON.parse(readFileSync(specPath, 'utf8'))
const draw = readFileSync(join(here, 'draw.js'), 'utf8')
process.stdout.write(`${draw}\nconst SPEC = ${JSON.stringify(spec)}\nreturn drawDiagram(editor, SPEC, { createShapeId, toRichText })\n`)
