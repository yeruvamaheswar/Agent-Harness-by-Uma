// tldraw-explain layout runtime. A classic script: it only defines drawDiagram().
// Runs unchanged in the tldraw MCP `exec` widget and in the headless check (verify.mjs).
// drawDiagram(editor, spec, { createShapeId, toRichText }) lays out the spec, draws it,
// measures the real shapes, and returns { ok, problems, counts }.
function drawDiagram(editor, SPEC, api) {
  const { createShapeId, toRichText } = api
  const C = Object.assign(
    { nodeW: 240, gapNode: 64, gapRank: 140, framePad: 56, frameTitle: 48, gapFrame: 160, labelPad: 40, minNodeGap: 60, minFrameGap: 120 },
    SPEC.spacing || {}
  )
  const P = SPEC.prefix || 'tx'
  const font = SPEC.font || 'sans'
  const sid = (s) => createShapeId(P + '-' + s)
  const problems = []
  const kinds = SPEC.kinds || {}
  const kindOf = (n) => kinds[n.kind] || { color: 'grey', label: n.kind || 'other' }

  // Redraw from scratch: remove shapes from an earlier run with the same prefix.
  const old = editor.getCurrentPageShapes().filter((s) => String(s.id).startsWith('shape:' + P + '-'))
  if (old.length) editor.deleteShapes(old.map((s) => s.id))

  const rich = (label, sub) => {
    const content = [{ type: 'paragraph', content: [{ type: 'text', text: label, marks: [{ type: 'bold' }] }] }]
    if (sub) content.push({ type: 'paragraph', content: [{ type: 'text', text: sub, marks: [{ type: 'code' }] }] })
    return { type: 'doc', content }
  }
  const nodeShape = (n, x, y, parentId) => ({
    id: sid('n-' + n.id), type: 'geo', x, y, parentId,
    props: { geo: n.geo || 'rectangle', w: C.nodeW, h: 56, color: kindOf(n).color, fill: 'semi', size: 's', font, richText: rich(n.label, n.sub) },
  })

  // 1. Measure each node's real height (geo labels grow the shape).
  const frames = SPEC.frames
  const allNodes = []
  for (const f of frames) for (const n of f.nodes) allNodes.push(Object.assign({ frame: f.id }, n))
  const seen = new Set()
  for (const n of allNodes) {
    if (seen.has(n.id)) problems.push('duplicate node id ' + n.id)
    seen.add(n.id)
  }
  editor.createShapes(allNodes.map((n) => nodeShape(n, -100000, 0)))
  const H = {}
  for (const n of allNodes) H[n.id] = editor.getShapePageBounds(sid('n-' + n.id)).h
  editor.deleteShapes(allNodes.map((n) => sid('n-' + n.id)))

  // Arrow label width estimate for spacing (size s, about 10 px per character); verified later.
  const labelW = (t) => (t ? t.length * 10 + 24 : 0)
  const edges = SPEC.edges || []
  const byId = Object.fromEntries(allNodes.map((n) => [n.id, n]))
  for (const e of edges) {
    if (!byId[e.from] || !byId[e.to]) problems.push('edge ' + e.from + ' -> ' + e.to + ' names an unknown node')
    if (!e.label) problems.push('edge ' + e.from + ' -> ' + e.to + ' has no label')
  }

  // 2. Lay out nodes inside each frame (relative to the frame's content origin).
  const rel = {}
  const size = {}
  for (const f of frames) {
    const dir = f.dir || 'LR'
    const ids = f.nodes.map((n) => n.id)
    const inner = edges.filter((e) => ids.includes(e.from) && ids.includes(e.to))
    let cols = []
    if (dir === 'grid') {
      const k = f.cols || 3
      ids.forEach((id, i) => { (cols[i % k] = cols[i % k] || []).push(id) })
    } else {
      const rank = Object.fromEntries(ids.map((id) => [id, 0]))
      for (let i = 0; i < ids.length; i++) for (const e of inner) if (!e.back) rank[e.to] = Math.max(rank[e.to], rank[e.from] + 1)
      for (const n of f.nodes) if (n.rank != null) rank[n.id] = n.rank
      for (const id of ids) (cols[rank[id]] = cols[rank[id]] || []).push(id)
      cols = cols.filter(Boolean)
    }
    const maxLabel = Math.max(0, ...inner.map((e) => labelW(e.label)))
    if (dir === 'TB') {
      // Ranks are rows; nodes in a row sit side by side.
      const rowGap = Math.max(C.gapRank, 30 + 2 * C.labelPad)
      const colStep = Math.max(C.nodeW + C.gapNode, maxLabel + C.gapNode)
      const rowsW = cols.map((r) => r.length * colStep - (colStep - C.nodeW))
      const W = Math.max(...rowsW)
      let y = 0
      cols.forEach((r, ri) => {
        const rh = Math.max(...r.map((id) => H[id]))
        let x = (W - rowsW[ri]) / 2
        for (const id of r) { rel[id] = { x, y: y + (rh - H[id]) / 2 }; x += colStep }
        y += rh + rowGap
      })
      size[f.id] = { w: W, h: y - rowGap }
    } else {
      // LR and grid: ranks are columns; nodes in a column stack top to bottom.
      const gap = dir === 'grid' ? C.gapNode + 20 : Math.max(C.gapRank, maxLabel + 2 * C.labelPad)
      const colsH = cols.map((c) => c.reduce((s, id) => s + H[id], 0) + (c.length - 1) * C.gapNode)
      const Hf = Math.max(...colsH)
      let x = 0
      cols.forEach((c, ci) => {
        let y = dir === 'grid' ? 0 : (Hf - colsH[ci]) / 2
        for (const id of c) { rel[id] = { x, y }; y += H[id] + C.gapNode }
        x += C.nodeW + gap
      })
      size[f.id] = { w: x - gap, h: Hf }
    }
  }

  // 3. Place frames: a legend row first, then SPEC.rows (arrays of frame ids), left to right.
  const legendItems = Object.entries(kinds)
  const legendH = legendItems.length * 40 + 24
  size.__legend = { w: 380, h: legendH }
  const rows = [['__legend']].concat(SPEC.rows || frames.map((f) => [f.id]))
  const fpos = {}
  let y = 0
  for (const r of rows) {
    let x = 0
    let rh = 0
    for (const fid of r) {
      if (!size[fid]) { problems.push('row names unknown frame ' + fid); continue }
      const fw = size[fid].w + 2 * C.framePad
      const fh = size[fid].h + 2 * C.framePad + C.frameTitle
      fpos[fid] = { x, y, w: fw, h: fh }
      x += fw + C.gapFrame
      rh = Math.max(rh, fh)
    }
    y += rh + C.gapFrame
  }

  // 4. Draw frames, titles, nodes.
  const titleOf = { __legend: 'Legend' }
  for (const f of frames) titleOf[f.id] = f.title
  for (const fid of Object.keys(fpos)) {
    const p = fpos[fid]
    editor.createShape({ id: sid('f-' + fid), type: 'frame', x: p.x, y: p.y, props: { w: p.w, h: p.h, name: titleOf[fid] } })
    editor.createShape({
      id: sid('t-' + fid), type: 'text', parentId: sid('f-' + fid), x: C.framePad, y: 16,
      props: { richText: toRichText(titleOf[fid]), size: 'm', font, autoSize: true, color: 'black' },
    })
  }
  for (const n of allNodes) {
    const r = rel[n.id]
    editor.createShape(nodeShape(n, C.framePad + r.x, C.framePad + C.frameTitle + r.y, sid('f-' + n.frame)))
  }
  // Legend: one swatch and label per kind, then the layout-check line.
  legendItems.forEach(([, k], i) => {
    const yy = C.framePad + C.frameTitle + i * 40
    editor.createShape({ id: sid('ls-' + i), type: 'geo', parentId: sid('f-__legend'), x: C.framePad, y: yy, props: { geo: 'rectangle', w: 36, h: 24, color: k.color, fill: 'solid', size: 's' } })
    editor.createShape({ id: sid('lt-' + i), type: 'text', parentId: sid('f-__legend'), x: C.framePad + 52, y: yy - 2, props: { richText: toRichText(k.label), size: 's', font, autoSize: true } })
  })

  // 5. Arrows, bound to node centres.
  const mkArrow = (e, i, bend) => {
    const aid = sid('a-' + i)
    if (editor.getShape(aid)) editor.deleteShapes([aid])
    editor.createShape({ id: aid, type: 'arrow', x: 0, y: 0, props: { start: { x: 0, y: 0 }, end: { x: 1, y: 1 }, bend, size: 's', font, color: e.color || 'black', richText: toRichText(e.label || '') } })
    const b = (to, terminal) => ({ type: 'arrow', fromId: aid, toId: to, props: { terminal, normalizedAnchor: { x: 0.5, y: 0.5 }, isExact: false, isPrecise: false } })
    editor.createBindings([b(sid('n-' + e.from), 'start'), b(sid('n-' + e.to), 'end')])
    return aid
  }

  // 6. Verify with real geometry.
  const nodeRects = () => allNodes.map((n) => ({ id: n.id, b: editor.getShapePageBounds(sid('n-' + n.id)) }))
  const gapBetween = (a, b) => Math.max(a.x - b.maxX, b.x - a.maxX, a.y - b.maxY, b.y - a.maxY)
  const inside = (pt, b, m) => pt.x > b.x + m && pt.x < b.maxX - m && pt.y > b.y + m && pt.y < b.maxY - m
  const arrowParts = (aid) => {
    const shape = editor.getShape(aid)
    const tr = editor.getShapePageTransform(shape)
    const g = editor.getShapeGeometry(shape)
    const kids = g.children || [g]
    const body = kids.find((k) => !k.isLabel) || kids[0]
    const label = kids.find((k) => k.isLabel)
    const pts = []
    const v = body.vertices || []
    for (let i = 0; i + 1 < v.length; i++) {
      const steps = Math.max(1, Math.ceil(Math.hypot(v[i + 1].x - v[i].x, v[i + 1].y - v[i].y) / 8))
      for (let s = 0; s <= steps; s++) pts.push(tr.applyToPoint({ x: v[i].x + ((v[i + 1].x - v[i].x) * s) / steps, y: v[i].y + ((v[i + 1].y - v[i].y) * s) / steps }))
    }
    let lb = null
    if (label) {
      const c = label.vertices.map((p) => tr.applyToPoint(p))
      const xs = c.map((p) => p.x), ys = c.map((p) => p.y)
      lb = { x: Math.min(...xs), y: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }
    }
    return { pts, lb }
  }
  const arrowIssues = (e, aid, rects) => {
    const { pts, lb } = arrowParts(aid)
    const out = []
    for (const r of rects) {
      if (r.id === e.from || r.id === e.to) continue
      if (pts.some((p) => inside(p, r.b, 2))) out.push('arrow ' + e.from + ' -> ' + e.to + ' crosses node ' + r.id)
      if (lb && gapBetween(lb, r.b) < 8) out.push('label "' + e.label + '" touches node ' + r.id)
    }
    return { out, lb }
  }
  const rects = nodeRects()
  const labelBoxes = []
  edges.forEach((e, i) => {
    if (!byId[e.from] || !byId[e.to]) return
    // Try straight first, then bends both ways; keep the first clean route.
    const tries = e.bend != null ? [e.bend] : [0, 80, -80, 160, -160, 240, -240]
    let best = null
    for (const bend of tries) {
      const aid = mkArrow(e, i, bend)
      const r = arrowIssues(e, aid, rects)
      if (!best || r.out.length < best.out.length) best = { bend, out: r.out, lb: r.lb }
      if (!r.out.length) break
    }
    if (best.out.length) mkArrow(e, i, best.bend)
    problems.push(...best.out)
    if (best.lb) labelBoxes.push({ e, b: best.lb })
  })
  for (let i = 0; i < labelBoxes.length; i++)
    for (let j = i + 1; j < labelBoxes.length; j++)
      if (gapBetween(labelBoxes[i].b, labelBoxes[j].b) < 4) problems.push('labels "' + labelBoxes[i].e.label + '" and "' + labelBoxes[j].e.label + '" overlap')
  for (let i = 0; i < rects.length; i++)
    for (let j = i + 1; j < rects.length; j++) {
      const g = gapBetween(rects[i].b, rects[j].b)
      if (g < C.minNodeGap) problems.push('nodes ' + rects[i].id + ' and ' + rects[j].id + ' are ' + Math.round(g) + 'px apart')
    }
  const fids = Object.keys(fpos)
  for (let i = 0; i < fids.length; i++)
    for (let j = i + 1; j < fids.length; j++) {
      const g = gapBetween(editor.getShapePageBounds(sid('f-' + fids[i])), editor.getShapePageBounds(sid('f-' + fids[j])))
      if (g < C.minFrameGap) problems.push('frames ' + fids[i] + ' and ' + fids[j] + ' are ' + Math.round(g) + 'px apart')
    }
  for (const n of allNodes) {
    const nb = editor.getShapePageBounds(sid('n-' + n.id))
    const fb = editor.getShapePageBounds(sid('f-' + n.frame))
    if (nb.x < fb.x || nb.maxX > fb.maxX || nb.y < fb.y + C.frameTitle || nb.maxY > fb.maxY) problems.push('node ' + n.id + ' is clipped by frame ' + n.frame)
  }
  for (const fid of fids) {
    const tb = editor.getShapePageBounds(sid('t-' + fid))
    const fb = editor.getShapePageBounds(sid('f-' + fid))
    if (tb.maxX > fb.maxX - 8) problems.push('title of frame ' + fid + ' is clipped')
  }

  const counts = { frames: frames.length, nodes: allNodes.length, arrows: edges.length }
  const line = problems.length ? 'Layout check: ' + problems.length + ' problem(s)' : 'Layout check: passed, ' + counts.nodes + ' nodes, ' + counts.arrows + ' arrows'
  editor.createShape({
    id: sid('check'), type: 'text', parentId: sid('f-__legend'), x: C.framePad, y: C.framePad + C.frameTitle + legendItems.length * 40 + 8,
    props: { richText: toRichText(line), size: 's', font, autoSize: true, color: problems.length ? 'red' : 'green' },
  })
  // The check line itself must fit inside the legend.
  const cb = editor.getShapePageBounds(sid('check'))
  const lfb = editor.getShapePageBounds(sid('f-__legend'))
  if (cb.maxX > lfb.maxX || cb.maxY > lfb.maxY) editor.updateShape({ id: sid('f-__legend'), type: 'frame', props: { w: Math.max(lfb.w, cb.maxX - lfb.x + C.framePad), h: Math.max(lfb.h, cb.maxY - lfb.y + 24) } })
  editor.zoomToFit()
  return { ok: problems.length === 0, problems, counts }
}
