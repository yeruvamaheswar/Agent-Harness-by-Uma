import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_WEIGHTS, modelSwitches, parseClaudeSession, parseCodexSession, parseWeights, summarize, units, usageReport, formatUsageReport } from '../src/usage-report.ts';
import { rowUnits, parseStream } from '../src/evals.ts';

const usage = (u: Record<string, unknown>) => ({ input_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 10, ...u });
const line = (v: unknown) => JSON.stringify(v);

// Two lines of one response (same message id) carry the same usage; they count once.
const CLAUDE = [
  line({ cwd: '/x/proj', message: { id: 'm1', model: 'claude-opus-5-5', usage: usage({ cache_creation_input_tokens: 1000, cache_creation: { ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 0 } }), content: [{ type: 'tool_use', id: 't1', name: 'Bash' }] } }),
  line({ message: { id: 'm1', model: 'claude-opus-5-5', usage: usage({ cache_creation_input_tokens: 1000, cache_creation: { ephemeral_1h_input_tokens: 1000, ephemeral_5m_input_tokens: 0 } }), content: [{ type: 'text', text: 'hi' }] } }),
  line({ message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'abcdef' }] } }),
  line({ message: { id: 'm2', model: 'claude-sonnet-5-5', usage: usage({ cache_read_input_tokens: 300000, cache_creation_input_tokens: 50 }), content: [{ type: 'tool_use', id: 't2', name: 'Read' }] } }),
  line({ message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: [{ type: 'image', source: {} }, { type: 'text', text: 'ab' }] }] } }),
  line({ message: { id: 'm3', model: '<synthetic>', usage: usage({}) } }),
  line({ message: { id: 'm4', model: 'claude-opus-5-5', usage: usage({}) } }),
  '{"partial',
].join('\n');

test('claude: one request per message id, cache write split by TTL, tools attributed', () => {
  const s = parseClaudeSession(CLAUDE, 'f.jsonl');
  assert.equal(s.project, 'proj');
  assert.equal(s.requests.length, 4);
  assert.deepEqual(s.requests[0].tokens, { uncached: 2, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 1000, output: 10 });
  // no TTL breakdown: the whole cache write counts as 5-minute
  assert.deepEqual(s.requests[1].tokens, { uncached: 2, cacheRead: 300000, cacheWrite5m: 50, cacheWrite1h: 0, output: 10 });
  assert.equal(s.requests[1].context, 300052);
  assert.deepEqual(s.toolText, { Bash: 6, Read: 2 });
  assert.deepEqual(s.toolImages, { Read: 1 });
  // opus -> sonnet -> (synthetic skipped) -> opus
  assert.equal(modelSwitches(s), 2);
});

test('claude: a 1-hour write with no total never gives a negative 5-minute write', () => {
  const s = parseClaudeSession(line({ message: { id: 'x', usage: { input_tokens: 1, output_tokens: 1, cache_creation: { ephemeral_1h_input_tokens: 1000 } } } }), 'f');
  assert.equal(s.requests[0].tokens.cacheWrite5m, 0);
  assert.equal(s.requests[0].tokens.cacheWrite1h, 1000);
});

test('codex: uncached = input - cached; one request per response id', () => {
  const rec = (id: string) => line({ type: 'token_usage_record', payload: { response_id: id, model: 'gpt-6.1-sol', usage: { input_tokens: 22700, cached_input_tokens: 11776, cache_write_input_tokens: 0, output_tokens: 274 } } });
  const s = parseCodexSession([line({ type: 'session_meta', payload: { cwd: '/a/repo' } }), rec('r1'), rec('r1'), rec('r2')].join('\n'), 'c.jsonl');
  assert.equal(s.project, 'repo');
  assert.equal(s.requests.length, 2);
  assert.deepEqual(s.requests[0].tokens, { uncached: 10924, cacheRead: 11776, cacheWrite5m: 0, cacheWrite1h: 0, output: 274 });
  assert.equal(s.requests[0].context, 22700);
});

test('units use the weights; summary shares and context percentiles', () => {
  assert.equal(units({ uncached: 10, cacheRead: 100, cacheWrite5m: 4, cacheWrite1h: 1, output: 2 }), 10 + 10 + 5 + 2 + 10);
  const sum = summarize([parseClaudeSession(CLAUDE, 'f.jsonl')]);
  assert.equal(sum.requests, 4);
  assert.equal(sum.modelSwitches, 2);
  assert.equal(sum.sessions.withModelSwitch, 1);
  assert.equal(sum.leadContext.max, 300052);
  assert.ok(sum.leadContext.shareAbove200k > 99);
  assert.equal(sum.tools[0].name, 'Bash');
  assert.equal(sum.tools.find((t) => t.name === 'Read')?.images, 1);
  const total = Object.values(sum.unitShare).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - 100) < 0.5, `shares add to 100, got ${total}`);
});

test('weights file: partial override, unknown key and negative value refused', () => {
  assert.deepEqual(parseWeights('{"cacheRead":0.25}'), { ...DEFAULT_WEIGHTS, cacheRead: 0.25 });
  assert.throws(() => parseWeights('{"reads":1}'), /Unknown weight reads/);
  assert.throws(() => parseWeights('{"output":-1}'), /0 or more/);
  for (const bad of ['[1,2,3]', 'null', '3']) assert.throws(() => parseWeights(bad), /JSON object/, bad);
});

test('usageReport reads lead and child Claude sessions and Codex rollouts from folders', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'usage-report-'));
  try {
    await mkdir(join(dir, 'claude/p1/s1/subagents'), { recursive: true });
    await writeFile(join(dir, 'claude/p1/s1.jsonl'), CLAUDE);
    await writeFile(join(dir, 'claude/p1/s1/subagents/agent-a.jsonl'), line({ message: { id: 'c1', model: 'claude-haiku-5-5', usage: usage({}) } }));
    await mkdir(join(dir, 'codex/2026/12/15'), { recursive: true });
    await writeFile(join(dir, 'codex/2026/12/15/rollout.jsonl'), line({ type: 'token_usage_record', payload: { response_id: 'r', usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 1 } } }));
    const r = await usageReport({ claudeDir: join(dir, 'claude'), codexDir: join(dir, 'codex') });
    assert.deepEqual(r.claude.sessions, { total: 2, lead: 1, child: 1, withModelSwitch: 1 });
    assert.equal(r.claude.requests, 5);
    assert.equal(r.codex.requests, 1);
    const text = formatUsageReport(r);
    assert.match(text, /Claude Code: 2 sessions \(1 lead, 1 child\), 5 requests/);
    assert.doesNotMatch(text, /abcdef/, 'no transcript text in the report');
    const empty = await usageReport({ claudeDir: join(dir, 'none'), codexDir: join(dir, 'none') });
    assert.equal(empty.claude.requests, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('eval rowUnits: null without cache fields; Codex cached part comes out of input', () => {
  const base = { inputTokens: 100, outputTokens: 10 };
  assert.equal(rowUnits({ ...base, platform: 'claude' }), null);
  assert.equal(rowUnits({ ...base, platform: 'claude', cacheReadTokens: 1000, cacheWriteTokens: 0 }), 100 + 100 + 50);
  assert.equal(rowUnits({ ...base, platform: 'codex', cacheReadTokens: 60, cacheWriteTokens: 0 }), 40 + 6 + 50);
});

test('Codex event snapshots count one request per cumulative total, without duplicating usage records',async()=>{
 const raw=await readFile(join(import.meta.dirname,'fixtures/usage/codex-rollout.jsonl'),'utf8');
 const s=parseCodexSession([raw,raw].join('\n'),'rollout');
 assert.deepEqual(s.requests.map(r=>r.tokens),[{uncached:3508,cacheRead:41856,cacheWrite5m:0,cacheWrite1h:0,output:322}]);
 const rec=line({type:'token_usage_record',payload:{response_id:'a',usage:{input_tokens:45364,cached_input_tokens:41856,output_tokens:322}}});
 assert.equal(parseCodexSession([raw,rec].join('\n'),'mixed').requests.length,1);
});
test('one-hour writes cost the same in Claude transcripts and evaluation results',()=>{
 const u=usage({input_tokens:0,output_tokens:0,cache_creation_input_tokens:1000,cache_creation:{ephemeral_1h_input_tokens:1000}});
 const parsed=parseStream(line({type:'result',usage:u}));
 const expected=units(parseClaudeSession(line({message:{id:'1',usage:u}}),'f').requests[0].tokens);
 assert.equal(expected,2000);
 assert.equal(rowUnits({...parsed,platform:'claude'}),expected);
});
