import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadSnapshot,digest,publish,activate} from '../src/core.ts';
import {repoInstall} from '../src/repo.ts';
import {syncRepos} from '../src/repo-sync.ts';

const MANIFEST='.agentic-harness/manifest.json';
const manifest=async(repo:string)=>JSON.parse(await readFile(join(repo,MANIFEST),'utf8'));
const exists=(p:string)=>access(p).then(()=>true,()=>false);
async function fixture(){
 const root=await mkdtemp(join(tmpdir(),'harness-rsync-'));
 await writeFile(join(root,'core.md'),'# Rules\nFirst policy.');
 await writeFile(join(root,'reference.md'),'# Tracer bullets\nSave one expense first.');
 await writeFile(join(root,'harness.config.json'),JSON.stringify({core:'core.md',documents:[{id:'guide',title:'Engineering',domain:'engineering',path:'reference.md',sourceUrl:'https://example.com/guide'}]}));
 await publish(root,'1.0.0',digest(await loadSnapshot(root)),true);
 const repo=async()=>mkdtemp(join(tmpdir(),'harness-rsync-repo-'));
 const full=await repo(),pointer=await repo(),fresh=await repo(),excluded=await repo(),broken=await repo();
 await repoInstall(root,full,{mode:'full'});await repoInstall(root,pointer,{mode:'pointer'});await repoInstall(root,excluded,{mode:'full'});await repoInstall(root,broken,{mode:'full'});
 await writeFile(join(broken,MANIFEST),'not json');
 await mkdir(join(root,'.state'),{recursive:true});
 await writeFile(join(root,'.state/repos.json'),JSON.stringify({schemaVersion:1,repos:[
  {path:full,install:true},{path:pointer,install:true},{path:fresh,install:true},{path:excluded,install:false},{path:broken,install:true}]}));
 await writeFile(join(root,'core.md'),'# Rules\nSecond policy.');
 await publish(root,'1.1.0',digest(await loadSnapshot(root)),true);
 return {root,full,pointer,fresh,excluded,broken};
}

test('a new release reaches every installed repo in its own mode; new, excluded and broken repos are left alone',async()=>{
 const f=await fixture(),r=await syncRepos(f.root),by=(p:string)=>r.find(x=>x.path===p);
 assert.deepEqual(by(f.full),{path:f.full,version:'1.1.0',mode:'full'});
 assert.deepEqual(by(f.pointer),{path:f.pointer,version:'1.1.0',mode:'pointer'});
 assert.equal((await manifest(f.full)).release.version,'1.1.0');
 assert.equal((await manifest(f.pointer)).mode,'pointer');
 assert.match(await readFile(join(f.full,'AGENTS.md'),'utf8'),/Second policy/);
 assert.match(by(f.fresh)!.skipped!,/No harness install yet/);
 assert.equal(await exists(join(f.fresh,'AGENTS.md')),false);
 assert.equal(by(f.excluded),undefined);
 assert.equal((await manifest(f.excluded)).release.version,'1.0.0');
 assert.ok(by(f.broken)!.error);
});

test('a rollback brings the repos back to the older release',async()=>{
 const f=await fixture();await syncRepos(f.root);
 await activate(f.root,'1.0.0');await syncRepos(f.root);
 assert.equal((await manifest(f.full)).release.version,'1.0.0');
 assert.doesNotMatch(await readFile(join(f.full,'AGENTS.md'),'utf8'),/Second policy/);
});

test('without an inventory file the sync does nothing',async()=>{
 const root=await mkdtemp(join(tmpdir(),'harness-rsync-empty-'));
 assert.deepEqual(await syncRepos(root),[]);
});

test('an unreadable inventory is reported as an error, not as nothing to do',async()=>{
 const root=await mkdtemp(join(tmpdir(),'harness-rsync-bad-'));
 await mkdir(join(root,'.state'),{recursive:true});
 await writeFile(join(root,'.state/repos.json'),JSON.stringify({schemaVersion:1,repos:[{path:'relative/path',install:true}]}));
 const r=await syncRepos(root);
 assert.equal(r.length,1);assert.match(r[0].error!,/absolute path/);
});
