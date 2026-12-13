import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import {
  assignWave,
  diffTables,
  loadTable,
  providerOf,
  validateTable,
} from '../tools/agents/skills/multi-agent-planning/scripts/routing.ts';
import type { Table } from '../tools/agents/skills/multi-agent-planning/scripts/routing.ts';
import { familyOf, parseModelRef } from '../tools/agents/skills/autonomous-engineering/scripts/dispatch.ts';

const ROOT = join(import.meta.dirname, '..');
const ROUTING_SCRIPT = join(ROOT, 'tools/agents/skills/multi-agent-planning/scripts/routing.ts');
const T = loadTable();
const clone = (): Table => JSON.parse(JSON.stringify(T));
const prov = (s: string) => providerOf(parseModelRef(s));
const fam = (s: string) => familyOf(parseModelRef(s));

test('risk slice with no usage gets a panel with 3 different providers and model families', () => {
  const [a] = assignWave([{ id: '1', task: 'risk' }], T);
  assert.ok(a.panel, 'risk slice should get a panel');
  assert.equal(a.panel.builders.length, 2);
  assert.equal(a.panel.builders[0], a.model);
  assert.equal(a.panel.builders[0], 'Claude (fable/medium)');
  assert.equal(a.panel.builders[1], 'Codex CLI (gpt-6.3-astra/high)');
  assert.equal(a.panel.judge, 'Antigravity (gemini-4-neon/high)');
  const providers = new Set([prov(a.panel.builders[0]), prov(a.panel.builders[1]), prov(a.panel.judge)]);
  assert.equal(providers.size, 3, `expected 3 distinct providers, got ${[...providers].join(', ')}`);
  const families = new Set([fam(a.panel.builders[0]), fam(a.panel.builders[1]), fam(a.panel.judge)]);
  assert.equal(families.size, 3, `expected 3 distinct families, got ${[...families].join(', ')}`);
  assert.match(a.reason, /risk panel: 2 builders \+ judge on 3 pools/);
});

test('non-risk strong slice (architecture) gets no panel', () => {
  const [a] = assignWave([{ id: '2', task: 'architecture' }], T);
  assert.equal(a.panel, undefined);
  assert.doesNotMatch(a.reason, /panel/);
});

test('Codex at 75% skips panel with reason naming Codex', () => {
  const [a] = assignWave([{ id: '1', task: 'risk' }], T, [], { Codex: 75 });
  assert.equal(a.panel, undefined);
  assert.match(a.reason, /panel skipped:.*Codex/i);
  assert.equal(a.model, 'Claude (fable/medium)', 'strong effort unchanged');
});

test('Codex down (--down) skips panel', () => {
  const [a] = assignWave([{ id: '1', task: 'risk' }], T, ['Codex']);
  assert.equal(a.panel, undefined);
  assert.match(a.reason, /panel skipped:.*Codex/i);
});

test('Claude or Antigravity at or above skip_at skips panel and keeps strong effort', () => {
  const [busyA] = assignWave([{ id: '1', task: 'risk' }], T, [], { Claude: 70 });
  assert.equal(busyA.panel, undefined);
  assert.match(busyA.reason, /panel skipped:.*Claude/i);
  assert.equal(busyA.model, 'Claude (fable/medium)');

  const [busyJudge] = assignWave([{ id: '1', task: 'risk' }], T, [], { Antigravity: 70 });
  assert.equal(busyJudge.panel, undefined);
  assert.match(busyJudge.reason, /panel skipped:.*Antigravity/i);
});

test('single-builder model and reviewer for a risk slice are identical with and without the panel block', () => {
  const withoutPanel = clone();
  delete withoutPanel.panel;

  const [withP] = assignWave([{ id: '1', task: 'risk' }], T);
  const [noP] = assignWave([{ id: '1', task: 'risk' }], withoutPanel);
  assert.equal(withP.model, noP.model);
  assert.equal(withP.reviewer, noP.reviewer);
  assert.equal(withP.model, 'Claude (fable/medium)');
  assert.equal(withP.reviewer, 'Codex CLI (gpt-6.3-astra/high)');

  const [withPDown] = assignWave([{ id: '1', task: 'risk' }], T, ['Codex']);
  const [noPDown] = assignWave([{ id: '1', task: 'risk' }], withoutPanel, ['Codex']);
  assert.equal(withPDown.model, noPDown.model);
  assert.equal(withPDown.reviewer, noPDown.reviewer);
});

test('validateTable rejects skip_at 0, skip_at > 100, unknown row, empty rows, and blank lock; diff marks panel lock', () => {
  const badSkipZero = clone();
  badSkipZero.panel!.skip_at = 0;
  assert.match(validateTable(badSkipZero).join('\n'), /panel\.skip_at/);

  const badSkipHigh = clone();
  badSkipHigh.panel!.skip_at = 101;
  assert.match(validateTable(badSkipHigh).join('\n'), /panel\.skip_at/);

  const badRow = clone();
  badRow.panel!.rows = ['risk', 'no-such-row'];
  assert.match(validateTable(badRow).join('\n'), /unknown row "no-such-row"/);

  const emptyRows = clone();
  emptyRows.panel!.rows = [];
  assert.match(validateTable(emptyRows).join('\n'), /panel\.rows: list at least one row/);

  const badLock = clone();
  badLock.panel!.locked_by = '   ';
  assert.match(validateTable(badLock).join('\n'), /panel: locked_by must name/);

  const changed = clone();
  changed.panel!.skip_at = 80;
  const d = diffTables(T, changed);
  assert.ok(d.some(l => l.startsWith('! LOCKED (user 2026-12-13) ~ panel config changed')), d.join('\n'));
});

test('routing.ts check passes on the real table', () => {
  const out = execFileSync(process.execPath, ['--experimental-strip-types', ROUTING_SCRIPT, 'check'], { encoding: 'utf8' });
  const parsed = JSON.parse(out);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.errors, []);
});

// Regressions from the Codex Astra review of 5b0c233.
test('a fallback of the same model family as builder A gives no panel', () => {
  const t = JSON.parse(JSON.stringify(loadTable()));
  t.rows.find((r: { id: string }) => r.id === 'risk').fallback = 'Grok Build (gpt-6.3-astra/high)';
  const [a] = assignWave([{ id: '1', task: 'risk' }], t, ['Claude']) as any[];
  assert.equal(a.panel, undefined);
  assert.match(a.reason, /panel skipped/);
});

test('Grok Build Auto never judges, because its model family is unknown', () => {
  const t = JSON.parse(JSON.stringify(loadTable()));
  t.review.chains.strong.splice(1, 0, 'Grok Build (Auto)');
  const [a] = assignWave([{ id: '1', task: 'risk' }], t) as any[];
  assert.notEqual(a.panel?.judge, 'Grok Build (Auto)');
});
