import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,readdir,readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadSnapshot,digest,publish,activate} from '../src/core.ts';
import {install} from '../src/install.ts';
import {confirmStep} from '../src/manual-steps.ts';
import {repoInstall} from '../src/repo.ts';
import {skillsInstall} from '../src/skills.ts';
import {auditHarness,formatAudit,readRepoInventory} from '../src/audit.ts';

const code=join(dirname(fileURLToPath(import.meta.url)),'..'),cli=join(code,'src/cli.ts'),realSkills=join(code,'tools/agents/skills');
async function fixture(){
 const base=await mkdtemp(join(tmpdir(),'harness-audit-')),root=join(base,'root'),home=join(base,'home'),source=join(base,'source'),repo=join(base,'repo');
 for(const d of [root,home,repo,join(source,'alpha'),join(source,'thread-continuity')])await mkdir(d,{recursive:true});
 await writeFile(join(source,'alpha/SKILL.md'),'alpha\n');await writeFile(join(source,'thread-continuity/SKILL.md'),'tc\n');
 await writeFile(join(root,'core.md'),'# Rules\nBuild a tracer bullet.');await writeFile(join(root,'reference.md'),'# Guide\nVerify.');
 await writeFile(join(root,'harness.config.json'),JSON.stringify({core:'core.md',documents:[{id:'guide',title:'Engineering',domain:'engineering',path:'reference.md',sourceUrl:null}]}));
 await publish(root,'1.0.0',digest(await loadSnapshot(root)),true);
 return {base,root,home,source,repo,opts:{home,source}};
}
async function installAll(f:Awaited<ReturnType<typeof fixture>>){
 for(const p of ['claude','codex','antigravity','cursor-files'])await install(f.root,p,f.home);
 await confirmStep(f.root,'cursor-user-rules');
 await skillsInstall(f.root,['alpha'],f.opts);
}
const codes=(r:{findings:{code:string;target:string}[]})=>r.findings.map(f=>`${f.target}:${f.code}`).sort();

test('a fully installed fake home gives no findings and the shared interface 2 shape',async()=>{
 const f=await fixture();await installAll(f);
 const r=await auditHarness(f.root,f.opts);
 assert.deepEqual(r.findings,[]);
 assert.equal(r.schemaVersion,1);assert.equal(r.reposChecked,false);assert.deepEqual(r.repos,[]);
 assert.equal(r.activeVersion,'1.0.0');assert.match(r.activeDigest!,/^[0-9a-f]{64}$/);assert.ok(!isNaN(Date.parse(r.checkedAt)));
 assert.deepEqual(r.hosts.map(h=>h.platform),['claude','codex','antigravity','cursor-files','cursor-user-rules']);
 assert.deepEqual(r.hosts.map(h=>h.kind),['managed-file','managed-file','managed-file','mcp','manual-confirm']);
 assert.ok(r.hosts.every(h=>h.configurationVerified&&h.versionMatches&&h.expected==='1.0.0'));
 assert.deepEqual(r.skills.map(s=>[s.name,s.agentsState,s.claudeState,s.receipt,s.optional]),[['alpha','current','linked',true,false],['thread-continuity','absent','absent',false,true]]);
});

test('an empty home reports a missing-install finding for every host and skill, but not the optional skill',async()=>{
 const f=await fixture();
 const r=await auditHarness(f.root,f.opts);
 assert.deepEqual(codes(r),['alpha:skill-absent','antigravity:missing-install','claude:missing-install','codex:missing-install','cursor-files:missing-install','cursor-user-rules:manual-step-needed'].sort());
 for(const x of r.findings){assert.deepEqual(Object.keys(x).sort(),['actual','code','detail','expected','fix','scope','target']);assert.ok(x.fix.length>0);}
 assert.equal(r.findings.find(x=>x.target==='claude')!.fix,'npm run harness -- install claude');
 assert.equal(r.findings.find(x=>x.target==='cursor-user-rules')!.fix,'npm run harness -- confirm cursor-user-rules');
});

test('a host on an older release is a version-mismatch finding',async()=>{
 const f=await fixture();await installAll(f);
 await writeFile(join(f.root,'core.md'),'# Rules\nSecond policy.');
 await publish(f.root,'1.1.0',digest(await loadSnapshot(f.root)),true);
 const r=await auditHarness(f.root,f.opts);
 // The session hook sends every later release, so the confirmed User Rule deletion is not asked again.
 assert.deepEqual(codes(r),['antigravity:version-mismatch','claude:version-mismatch','codex:version-mismatch','cursor-files:version-mismatch']);
 const c=r.findings.find(x=>x.target==='claude')!;
 assert.deepEqual([c.scope,c.expected,c.actual],['host','1.1.0','1.0.0']);
});

test('an edited managed block is a drift finding',async()=>{
 const f=await fixture();await installAll(f);
 const path=join(f.home,'.claude','CLAUDE.md');
 await writeFile(path,'<!-- BEGIN AGENTIC HARNESS -->\nedited\n<!-- END AGENTIC HARNESS -->\n');
 assert.deepEqual(codes(await auditHarness(f.root,f.opts)),['claude:host-drift']);
});

test('a stale skill and a missing skill link are skill findings with exact fixes',async()=>{
 const f=await fixture();await installAll(f);
 await writeFile(join(f.source,'alpha/SKILL.md'),'alpha v2\n');
 const r=await auditHarness(f.root,f.opts);
 assert.deepEqual(codes(r),['alpha:skill-stale']);
 assert.equal(r.findings[0].scope,'skill');assert.equal(r.findings[0].fix,'npm run harness -- skills install alpha');
});

test('no active release is a release finding',async()=>{
 const f=await fixture();
 const r=await auditHarness(await mkdtemp(join(tmpdir(),'harness-audit-empty-')),f.opts);
 assert.equal(r.activeVersion,null);assert.equal(r.activeDigest,null);
 assert.ok(r.findings.some(x=>x.scope==='release'&&x.code==='no-active-release'));
});

async function inventory(f:Awaited<ReturnType<typeof fixture>>,repos:unknown[]){
 const file=join(f.base,'repos.json');
 await writeFile(file,JSON.stringify({schemaVersion:1,scannedAt:'2026-01-01T00:00:00Z',confirmedAt:'2026-01-01T00:00:00Z',repos}));
 return file;
}
test('with a repo inventory it checks install:true repos and repos that already carry a block, and flags old release and errors',async()=>{
 const f=await fixture();await installAll(f);
 await repoInstall(f.root,f.repo,{mode:'full',version:'1.0.0'});
 const stray=join(f.base,'stray');await mkdir(stray);await repoInstall(f.root,stray,{mode:'full',version:'1.0.0'});
 await writeFile(join(f.root,'core.md'),'# Rules\nSecond policy.');
 await publish(f.root,'1.1.0',digest(await loadSnapshot(f.root)),true);
 for(const p of ['claude','codex','antigravity','cursor-files'])await install(f.root,p,f.home);
 await confirmStep(f.root,'cursor-user-rules');
 const missing=join(f.base,'nope'),skipped=join(f.base,'skipped');
 const file=await inventory(f,[
  {path:f.repo,class:'personal',remote:'git@example.com:demo/app.git',install:true,confirmed:true},
  {path:missing,class:'personal',remote:'git@example.com:demo/gone.git',install:true,confirmed:true},
  {path:skipped,class:'work',remote:null,install:false,confirmed:false},
  {path:stray,class:'personal',remote:null,install:false,confirmed:false,observedRelease:null}]);
 const r=await auditHarness(f.root,{...f.opts,reposFile:file});
 assert.equal(r.reposChecked,true);assert.equal(r.repos.length,3);
 assert.ok(!r.repos.some(x=>x.path===skipped));
 assert.equal(r.repos.find(x=>x.path===stray)!.install,false);
 const ok=r.repos.find(x=>x.path===f.repo)!;
 assert.deepEqual([ok.class,ok.install,ok.expected,ok.version,ok.configurationVerified,ok.error],['personal',true,'1.1.0','1.0.0',true,null]);
 assert.equal(ok.mode,'full');
 const bad=r.repos.find(x=>x.path===missing)!;
 assert.equal(bad.configurationVerified,false);assert.ok(bad.error);
 assert.deepEqual(r.findings.filter(x=>x.scope==='repo').map(x=>`${x.target===stray?'stray':'x'}:${x.code}`).sort(),['stray:repo-duplicate-policy','stray:repo-version-mismatch','x:repo-duplicate-policy','x:repo-error','x:repo-version-mismatch']);
 assert.equal(r.findings.find(x=>x.target===f.repo&&x.code==='repo-version-mismatch')!.fix,`npm run harness -- repo install ${f.repo}`);
});

test('an edited block in a repo is reported as repo-drift',async()=>{
 const f=await fixture();await installAll(f);
 await repoInstall(f.root,f.repo,{mode:'full',version:'1.0.0'});
 const agents=join(f.repo,'AGENTS.md');await writeFile(agents,(await readFile(agents,'utf8')).replace('Build a tracer bullet.','Edited by hand.'));
 const file=await inventory(f,[{path:f.repo,class:'personal',remote:null,install:true,confirmed:true}]);
 const r=await auditHarness(f.root,{...f.opts,reposFile:file});
 assert.deepEqual(r.findings.map(x=>x.code).sort(),['repo-drift','repo-duplicate-policy']);
});

test('an invalid inventory is a read error, not a finding',async()=>{
 const f=await fixture();
 await assert.rejects(readRepoInventory(join(f.base,'missing.json')),/repo inventory/i);
 const bad=join(f.base,'bad.json');await writeFile(bad,JSON.stringify({schemaVersion:2,repos:[]}));
 await assert.rejects(readRepoInventory(bad),/schemaVersion/);
});

test('formatAudit prints one line per finding, with the fix command',async()=>{
 const f=await fixture();
 const r=await auditHarness(f.root,f.opts),lines=formatAudit(r).trim().split('\n');
 assert.equal(lines.length,r.findings.length);
 assert.ok(lines.every(l=>l.includes('fix: npm run harness -- ')));
});

// CLI runs use a fake HOME. The skills source is the repo's own folder, so every real skill is installed first.
function runCli(f:Awaited<ReturnType<typeof fixture>>,...args:string[]){
 const env:Record<string,string|undefined>={...process.env,HOME:f.home};delete env.CLAUDE_CONFIG_DIR;delete env.CODEX_HOME;delete env.HARNESS_ROOT;
 return spawnSync(process.execPath,['--experimental-strip-types',cli,'--root',f.root,...args],{env,encoding:'utf8'});
}
test('CLI exit codes: 1 on a finding, 0 clean, 2 on a usage or read error',async()=>{
 const f=await fixture();
 const dirty=runCli(f,'audit','--json');
 assert.equal(dirty.status,1);assert.ok(JSON.parse(dirty.stdout).findings.length>0);
 const text=runCli(f,'audit');assert.equal(text.status,1);assert.match(text.stdout,/fix: npm run harness -- /);
 const bad=runCli(f,'audit','--repos',join(f.base,'nope.json'));assert.equal(bad.status,2);assert.match(bad.stderr,/repo inventory/i);
 const noArg=runCli(f,'audit','--repos');assert.equal(noArg.status,2);
 const stray=runCli(f,'audit','--bogus');assert.equal(stray.status,2);
 for(const p of ['claude','codex','antigravity','cursor-files'])await install(f.root,p,f.home);
 await confirmStep(f.root,'cursor-user-rules');
 const names=(await readdir(realSkills,{withFileTypes:true})).filter(e=>e.isDirectory()).map(e=>e.name);
 await skillsInstall(f.root,names,{home:f.home,source:realSkills});
 const clean=runCli(f,'audit','--json');
 assert.equal(clean.status,0,clean.stdout);assert.deepEqual(JSON.parse(clean.stdout).findings,[]);
});

// 2026-12-15: two findings that keep per-turn context lean.
test('hand-added text outside the managed block is host-unmanaged-text; packs and the block are not',async()=>{
 const f=await fixture();await installAll(f);
 const file=join(f.home,'.claude/CLAUDE.md');
 await writeFile(file,(await readFile(file,'utf8'))+'\n<!-- BEGIN AGENTIC HARNESS PACK me/x -->\npack text\n<!-- END AGENTIC HARNESS PACK me/x -->\n');
 assert.deepEqual((await auditHarness(f.root,f.opts)).findings,[],'a pack block is managed');
 await writeFile(file,'## Bridge\nuse bridge send\n\n'+(await readFile(file,'utf8')));
 const r=await auditHarness(f.root,f.opts);
 assert.deepEqual(codes(r),['claude:host-unmanaged-text']);
 assert.match(r.findings[0].detail,/outside the harness block \(Bridge\)/);
 assert.equal(r.findings[0].actual,`${Buffer.byteLength('## Bridge\nuse bridge send')} bytes`);
});
test('a full-mode repo is repo-duplicate-policy only when a global policy is installed; pointer mode is clean',async()=>{
 const f=await fixture(),inv=join(f.base,'repos.json');
 await repoInstall(f.root,f.repo,{mode:'full'});
 await writeFile(inv,JSON.stringify({schemaVersion:1,repos:[{path:f.repo,install:true}]}));
 const bare=await auditHarness(f.root,{...f.opts,reposFile:inv});
 assert.ok(!bare.findings.some(x=>x.code==='repo-duplicate-policy'),'no global install: the repo copy is the only one');
 await installAll(f);
 const dup=await auditHarness(f.root,{...f.opts,reposFile:inv});
 assert.deepEqual(codes(dup),[`${f.repo}:repo-duplicate-policy`]);
 assert.match(dup.findings[0].fix,/repo install .* --pointer$/);
 await repoInstall(f.root,f.repo,{mode:'pointer'});
 assert.deepEqual((await auditHarness(f.root,{...f.opts,reposFile:inv})).findings,[]);
});
