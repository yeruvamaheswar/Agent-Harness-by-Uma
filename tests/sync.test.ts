import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {publish,loadSnapshot,digest} from '../src/core.ts';
import {install,syncInstalls,uninstall} from '../src/install.ts';

async function fixture(){
  const root=await mkdtemp(join(tmpdir(),'harness-sync-')),home=await mkdtemp(join(tmpdir(),'harness-home-'));
  await writeFile(join(root,'core.md'),'# Rules\nFirst policy.');
  await writeFile(join(root,'reference.md'),'# Tracer bullets\nSave one expense first.');
  await writeFile(join(root,'harness.config.json'),JSON.stringify({core:'core.md',documents:[{id:'guide',title:'Engineering',domain:'engineering',path:'reference.md',sourceUrl:'https://example.com/guide'}]}));
  const release=async(v:string)=>publish(root,v,digest(await loadSnapshot(root)),true);
  await release('1.0.0');
  return {root,home,release,claude:join(home,'.claude/CLAUDE.md'),codex:join(home,'.codex/AGENTS.md'),gemini:join(home,'.gemini/GEMINI.md')};
}
const second=async(f:Awaited<ReturnType<typeof fixture>>)=>{await writeFile(join(f.root,'core.md'),'# Rules\nSecond policy.');await f.release('1.1.0');};

test('a release change reaches every installed platform, keeps user text, and adds no platform',async()=>{
  const f=await fixture();await mkdir(join(f.home,'.gemini'));await writeFile(f.gemini,'# My own rules\n');
  for(const p of ['claude','antigravity'])await install(f.root,p,f.home);
  await second(f);
  assert.deepEqual(await syncInstalls(f.root,f.home),[{platform:'claude',version:'1.1.0'},{platform:'antigravity',version:'1.1.0'}]);
  for(const path of [f.claude,f.gemini])assert.match(await readFile(path,'utf8'),/Harness release 1\.1\.0\.[\s\S]*Second policy\./);
  assert.match(await readFile(f.gemini,'utf8'),/^# My own rules\n/);
  await assert.rejects(readFile(f.codex,'utf8'),/ENOENT/);
});
test('one platform that fails is reported and the others still update',async()=>{
  const f=await fixture();for(const p of ['claude','antigravity'])await install(f.root,p,f.home);
  await second(f);await writeFile(f.claude,'<!-- BEGIN AGENTIC HARNESS -->\nbroken\n');
  const r=await syncInstalls(f.root,f.home);
  assert.match(r[0].error!,/Malformed or duplicate managed markers/);
  assert.deepEqual(r[1],{platform:'antigravity',version:'1.1.0'});
});
test('a shell that resolves another config folder skips that platform and writes nothing there',async()=>{
  const f=await fixture();await install(f.root,'claude',f.home);await second(f);
  const elsewhere=await mkdtemp(join(tmpdir(),'harness-other-'));
  const r=await syncInstalls(f.root,elsewhere);
  assert.match(r[0].skipped!,/Run install claude to move it/);
  await assert.rejects(readFile(join(elsewhere,'.claude/CLAUDE.md'),'utf8'),/ENOENT/);
  assert.match(await readFile(f.claude,'utf8'),/Harness release 1\.0\.0\./);
});
test('uninstall after a sync returns to the state before the harness; a user edit between releases is kept',async()=>{
  const f=await fixture();await mkdir(join(f.home,'.gemini'));await writeFile(f.gemini,'# My own rules\n');
  for(const p of ['claude','antigravity'])await install(f.root,p,f.home);
  await writeFile(f.gemini,(await readFile(f.gemini,'utf8'))+'# Added later\n');
  await second(f);await syncInstalls(f.root,f.home);
  await uninstall(f.root,'claude');await uninstall(f.root,'antigravity');
  await assert.rejects(readFile(f.claude,'utf8'),/ENOENT/);
  assert.match(await readFile(f.gemini,'utf8'),/# Added later/);
});
