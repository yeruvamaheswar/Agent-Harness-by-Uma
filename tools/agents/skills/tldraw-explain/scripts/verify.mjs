#!/usr/bin/env node
// Lay out a diagram spec in real tldraw (headless Chrome), check it, and write
// OUT.tldr (opens in tldraw.com and the tldraw VS Code extension), OUT.png, and OUT.check.json.
// Usage: node verify.mjs SPEC.json OUT   (OUT is a path without extension)
// Exit 0 when the layout check passes, 1 when it finds problems, 2 on a usage or run error.
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'

const [specPath, outBase] = process.argv.slice(2)
if (!specPath || !outBase) {
  console.error('usage: node verify.mjs SPEC.json OUT')
  process.exit(2)
}
const here = dirname(fileURLToPath(import.meta.url))
const spec = JSON.parse(readFileSync(specPath, 'utf8'))
const draw = readFileSync(join(here, 'draw.js'), 'utf8')
const TL = process.env.TLDRAW_VERSION || '5.7.0'
const R = '19.1.0'
const chrome = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
if (!existsSync(chrome)) {
  console.error('Chrome not found. Set CHROME_BIN to a Chrome or Chromium binary.')
  process.exit(2)
}

const html = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://esm.sh/tldraw@${TL}/tldraw.css">
<style>html,body,#root{margin:0;width:100%;height:100%}</style>
<script type="importmap">{"imports":{"react":"https://esm.sh/react@${R}","react/":"https://esm.sh/react@${R}/","react-dom":"https://esm.sh/react-dom@${R}?deps=react@${R}","react-dom/":"https://esm.sh/react-dom@${R}&deps=react@${R}/","tldraw":"https://esm.sh/tldraw@${TL}?deps=react@${R},react-dom@${R}"}}</script>
<script>${draw}</script>
</head><body><div id="root"></div><pre id="out">pending</pre>
<script type="module">
import React from 'react'; import { createRoot } from 'react-dom/client'; import * as T from 'tldraw'
const SPEC = ${JSON.stringify(spec)}
const out = document.getElementById('out')
const b64 = (s) => btoa(unescape(encodeURIComponent(s)))
const done = (o) => { out.textContent = 'RESULT:' + b64(JSON.stringify(o)) + ':END' }
window.onerror = (m) => done({ error: String(m) })
createRoot(document.getElementById('root')).render(React.createElement(T.Tldraw, { onMount: async (editor) => {
  try {
    const report = drawDiagram(editor, SPEC, { createShapeId: T.createShapeId, toRichText: T.toRichText })
    await document.fonts.ready
    const tldr = await T.serializeTldrawJson(editor)
    const ids = [...editor.getCurrentPageShapeIds()]
    const img = await editor.toImageDataUrl(ids, { format: 'png', background: true, scale: 1, padding: 32 })
    done({ report, tldr, png: img.url })
  } catch (e) { done({ error: String(e && e.stack || e) }) }
}}))
</script></body></html>`

const dir = mkdtempSync(join(tmpdir(), 'tldraw-explain-'))
const page = join(dir, 'page.html')
writeFileSync(page, html)
let dom
try {
  dom = execFileSync(chrome, ['--headless=new', '--disable-gpu', '--virtual-time-budget=60000', '--window-size=1600,1000', '--dump-dom', pathToFileURL(page).href], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], timeout: 180000 })
} catch (e) {
  // Chrome can exit non-zero after a complete dump (for example on GPU teardown); keep its output.
  dom = e.stdout || ''
  if (!dom) {
    console.error('Chrome run failed: ' + e.message)
    process.exit(2)
  }
}
const m = dom.match(/RESULT:([A-Za-z0-9+/=]+):END/)
if (!m) {
  console.error('No result from the page (network blocked or tldraw failed to load). Page: ' + page)
  process.exit(2)
}
const res = JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'))
if (res.error) {
  console.error('Page error: ' + res.error)
  process.exit(2)
}
const base = resolve(outBase)
writeFileSync(base + '.tldr', res.tldr)
writeFileSync(base + '.png', Buffer.from(res.png.split(',')[1], 'base64'))
writeFileSync(base + '.check.json', JSON.stringify(res.report, null, 2) + '\n')
console.log(JSON.stringify({ ok: res.report.ok, counts: res.report.counts, problems: res.report.problems, files: [base + '.tldr', base + '.png', base + '.check.json'] }, null, 2))
process.exit(res.report.ok ? 0 : 1)
