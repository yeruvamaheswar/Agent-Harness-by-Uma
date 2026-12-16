import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,stat,symlink,readlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {publish,loadSnapshot,digest} from '../src/core.ts';
import {install,syncInstalls,syncBuilder,uninstall} from '../src/install.ts';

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

async function builderFixture(){
  const f=await fixture(),src=await mkdtemp(join(tmpdir(),'harness-bin-')),bin=join(f.home,'.agents','bin');
  await mkdir(bin,{recursive:true});
  await writeFile(join(src,'md-view.sh'),'#!/usr/bin/env bash\necho new\n',{mode:0o755});
  await writeFile(join(src,'md-view.template.html'),'<p>new</p>\n');
  return {...f,src,bin};
}
test('sync updates an installed plan builder from the repo copy, backs it up first, and keeps it executable',async()=>{
  const f=await builderFixture();
  await writeFile(join(f.bin,'md-view.sh'),'#!/usr/bin/env bash\necho old\n',{mode:0o755});
  await writeFile(join(f.bin,'md-view.template.html'),'<p>new</p>\n');
  const r=(await syncBuilder(f.root,f.home,f.src))!;
  assert.deepEqual(r.updated,[join(f.bin,'md-view.sh')],'an unchanged template is not rewritten');
  assert.equal(await readFile(join(f.bin,'md-view.sh'),'utf8'),'#!/usr/bin/env bash\necho new\n');
  assert.equal((await stat(join(f.bin,'md-view.sh'))).mode&0o777,0o755);
  assert.equal(await readFile(join(f.root,r.backup!,'md-view.sh'),'utf8'),'#!/usr/bin/env bash\necho old\n');
  assert.equal(await syncBuilder(f.root,f.home,f.src),undefined,'a second sync has nothing to do');
});
test('sync leaves a missing builder alone and refuses to write through a symlink',async()=>{
  const f=await builderFixture();
  assert.equal(await syncBuilder(f.root,f.home,f.src),undefined,'not installed: nothing written');
  await assert.rejects(readFile(join(f.bin,'md-view.sh'),'utf8'),/ENOENT/);
  const elsewhere=join(f.src,'other.sh');await writeFile(elsewhere,'mine\n');await symlink(elsewhere,join(f.bin,'md-view.sh'));
  const r=(await syncBuilder(f.root,f.home,f.src))!;
  assert.match(r.skipped!,/is a symlink, so it was not updated/);
  assert.equal(await readlink(join(f.bin,'md-view.sh')),elsewhere);
  assert.equal(await readFile(elsewhere,'utf8'),'mine\n');
});
test('a release sync reports the builder it updated next to the platforms',async()=>{
  const f=await fixture();await install(f.root,'claude',f.home);await second(f);
  const bin=join(f.home,'.agents','bin');await mkdir(bin,{recursive:true});await writeFile(join(bin,'md-view.sh'),'stale\n',{mode:0o755});
  const r=await syncInstalls(f.root,f.home);
  assert.deepEqual(r[0],{platform:'claude',version:'1.1.0'});
  assert.equal(r[1].platform,'plan-builder');
  assert.deepEqual(r[1].updated,[join(bin,'md-view.sh')]);
  assert.equal(await readFile(join(bin,'md-view.sh'),'utf8'),await readFile(new URL('../tools/agents/bin/md-view.sh',import.meta.url),'utf8'));
});
