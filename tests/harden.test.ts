import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,mkdir,access,stat,symlink,readdir,link,rename} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {CODE_ROOT} from '../src/env.ts';
import {scanRepo,harden,renderVerify,HARDEN_DIR,LESSONS_FILE} from '../src/harden.ts';
import type {HardenReport} from '../src/harden.ts';

const run=promisify(execFile);
const exists=(path:string)=>access(path).then(()=>true,()=>false);
// A suppression built from parts, so this test file does not trip the hygiene gate.
const SUPPRESSED='const x = y as'+' any;\n';
async function repo(files:Record<string,string>){
 const dir=await mkdtemp(join(tmpdir(),'harden-repo-'));
 for(const [name,body] of Object.entries(files)){await mkdir(dirname(join(dir,name)),{recursive:true});await writeFile(join(dir,name),body);}
 await run('git',['init','-q',dir]);
 await run('git',['-C',dir,'add','-A']);
 await run('git',['-C',dir,'-c','user.name=t','-c','user.email=t@example.invalid','commit','-qm','fixture']);
 return dir;
}
async function harnessRoot(personal:string[]=[]){
 const root=await mkdtemp(join(tmpdir(),'harden-root-'));
 await mkdir(join(root,'.state'),{recursive:true});
 await writeFile(join(root,'.state','repos.json'),JSON.stringify({schemaVersion:1,repos:personal.map(path=>({path,class:'personal',install:false}))}));
 return root;
}
const status=(r:HardenReport)=>Object.fromEntries(r.checks.map(c=>[c.id,c.status]));
const NODE={
 'package.json':JSON.stringify({scripts:{test:'node --test',lint:'eslint .',typecheck:'tsc --noEmit'}}),
 'package-lock.json':'{}',
 '.github/workflows/ci.yml':'jobs:\n  test:\n    steps:\n      - run: npm ci\n      - run: npm test\n',
 'src/a.ts':SUPPRESSED+SUPPRESSED,
 'src/b.ts':SUPPRESSED,
 '.env':'TOKEN=not-a-real-secret\n',
 '.env.example':'TOKEN=\n',
 'AGENTS.md':'# Agents\n',
};

test('a Node repo: commands, CI, lockfile, secrets, suppressions and instructions are found',async()=>{
 const r=await scanRepo(await repo(NODE));
 assert.deepEqual(r.stack,['node']);
 assert.deepEqual(r.commands.map(c=>`${c.kind}: ${c.command}`),['test: npm test','lint: npm run lint','typecheck: npm run typecheck']);
 assert.deepEqual(status(r),{tests:'ok',typecheck:'ok',lint:'ok',ci:'ok',lockfile:'ok',secrets:'fail',suppressions:'fail','agent-instructions':'ok','verify-kit':'missing'});
 const secrets=r.checks.find(c=>c.id==='secrets')!;
 assert.match(secrets.detail,/\.env\b/);assert.doesNotMatch(secrets.detail,/\.env\.example/);
 assert.deepEqual(r.suppressions,{total:3,files:[{path:'src/a.ts',count:2},{path:'src/b.ts',count:1}]});
 assert.deepEqual(r.score,{ok:6,total:9});
});
test('a Python repo with pytest and ruff but no CI or lockfile; an empty repo has every required check open',async()=>{
 const py=await scanRepo(await repo({'pyproject.toml':'[project]\nname="x"\n[tool.pytest.ini_options]\n[tool.ruff]\n','tests/test_a.py':'def test_a():\n    assert True\n'}));
 assert.deepEqual(py.stack,['python']);
 assert.deepEqual(py.commands.map(c=>c.command),['python -m pytest','ruff check .']);
 assert.deepEqual(status(py),{tests:'ok',typecheck:'missing',lint:'ok',ci:'missing',lockfile:'missing',secrets:'ok',suppressions:'ok','agent-instructions':'missing','verify-kit':'missing'});
 const empty=await scanRepo(await repo({'README.md':'# x\n'}));
 assert.deepEqual(empty.stack,[]);
 assert.equal(empty.checks.find(c=>c.id==='tests')!.status,'missing');
 assert.equal(empty.checks.find(c=>c.id==='lockfile')!.status,'ok','no package manager, no lockfile needed');
});
test('a Node package with no dependencies needs no lockfile; one with dependencies does (regression: cold start)',async()=>{
 const none=await scanRepo(await repo({'package.json':JSON.stringify({scripts:{test:'node --test'}})}));
 assert.equal(none.checks.find(c=>c.id==='lockfile')!.status,'ok');
 assert.match(none.checks.find(c=>c.id==='lockfile')!.detail,/No dependencies to lock/);
 const deps=await scanRepo(await repo({'package.json':JSON.stringify({devDependencies:{typescript:'7.0.0'}})}));
 assert.equal(deps.checks.find(c=>c.id==='lockfile')!.status,'missing');
});
test('CI that never runs the tests fails the ci check; npm\'s placeholder test script is no test',async()=>{
 const r=await scanRepo(await repo({'package.json':JSON.stringify({scripts:{test:'echo "Error: no test specified" && exit 1'}}),'package-lock.json':'{}','.github/workflows/lint.yml':'steps:\n  - run: npm run lint\n'}));
 assert.equal(r.checks.find(c=>c.id==='tests')!.status,'missing');
 const ci=r.checks.find(c=>c.id==='ci')!;
 assert.equal(ci.status,'fail');assert.match(ci.detail,/no test command found in CI/);
});
test('read-only by default: the scan writes nothing; a folder that is not a Git repo is refused',async()=>{
 const dir=await repo(NODE);
 const before=(await run('git',['-C',dir,'status','--porcelain'])).stdout;
 const r=await harden(await harnessRoot(),dir);
 assert.deepEqual(r.written,[]);
 assert.equal(await exists(join(dir,HARDEN_DIR)),false);
 assert.equal((await run('git',['-C',dir,'status','--porcelain'])).stdout,before);
 await assert.rejects(scanRepo(await mkdtemp(join(tmpdir(),'harden-plain-'))),/not a Git repository/);
});
test('--write writes only the harden folder for a personal repo, keeps lessons, and refuses an unlisted repo',async()=>{
 const dir=await repo(NODE);
 await assert.rejects(harden(await harnessRoot(),dir,{write:true}),/not a personal repo in \.state\/repos\.json.*Nothing was written/);
 assert.equal(await exists(join(dir,HARDEN_DIR)),false);
 const root=await harnessRoot([dir]);
 const r=await harden(root,dir,{write:true});
 assert.deepEqual(r.written,[`${HARDEN_DIR}/report.md`,`${HARDEN_DIR}/report.json`,`${HARDEN_DIR}/verify.sh`,`${HARDEN_DIR}/lessons.jsonl`]);
 const changed=(await run('git',['-C',dir,'status','--porcelain','--untracked-files=all'])).stdout.split('\n').filter(Boolean).map(l=>l.slice(3));
 assert.deepEqual(changed.filter(f=>!f.startsWith(HARDEN_DIR+'/')),[],'nothing outside the harden folder');
 assert.equal(JSON.parse(await readFile(join(dir,HARDEN_DIR,'report.json'),'utf8')).schemaVersion,1);
 assert.match(await readFile(join(dir,HARDEN_DIR,'report.md'),'utf8'),/\| No secret files tracked \| required \| fail \|/);
 assert.equal((await stat(join(dir,HARDEN_DIR,'verify.sh'))).mode&0o111,0o111);
 assert.equal(LESSONS_FILE,'lessons.jsonl');
 assert.equal(await readFile(join(dir,HARDEN_DIR,'lessons.jsonl'),'utf8'),'');
 const lesson=JSON.stringify({date:'2026-12-15',failed:'a lesson',check:'a test'})+'\n';
 await writeFile(join(dir,HARDEN_DIR,'lessons.jsonl'),lesson);
 const again=await harden(root,dir,{write:true});
 assert.equal(again.written.includes(`${HARDEN_DIR}/lessons.jsonl`),false);
 assert.equal(await readFile(join(dir,HARDEN_DIR,'lessons.jsonl'),'utf8'),lesson);
 const other=await repo(NODE);
 assert.equal((await harden(await harnessRoot(),other,{write:true,allowWorkRepo:true})).written.length,4);
});
test('verify.sh runs each found command from the repo root and stops at the first failure',async()=>{
 const dir=await repo({'package.json':JSON.stringify({scripts:{test:'node -e "process.exit(0)"',lint:'node -e "process.exit(3)"',typecheck:'node -e "console.log(9)"'}}),'package-lock.json':'{}'});
 await harden(await harnessRoot([dir]),dir,{write:true});
 const out=await run('sh',[join(dir,HARDEN_DIR,'verify.sh')],{cwd:tmpdir()}).then(r=>({code:0,...r}),(e:{code:number;stdout:string})=>e);
 assert.equal(out.code,3);
 assert.match(out.stdout,/== test: npm test/);assert.match(out.stdout,/== lint: npm run lint/);assert.doesNotMatch(out.stdout,/== typecheck/);
 assert.match(renderVerify({commands:[]} as unknown as HardenReport),/No checks found[\s\S]*exit 1/);
});
test('harden CLI: prints the report, --json, and refuses an unknown flag',async()=>{
 const dir=await repo(NODE),root=await harnessRoot();
 const cli=(...a:string[])=>run(process.execPath,['--experimental-strip-types',join(CODE_ROOT,'src/cli.ts'),'--root',root,'harden',...a],{cwd:tmpdir(),env:{...process.env,HARNESS_ROOT:''}}).then(r=>({code:0,...r}),(e:{code:number;stdout:string;stderr:string})=>e);
 assert.match((await cli(dir)).stdout,/^# Harden report/);
 assert.equal(JSON.parse((await cli(dir,'--json')).stdout).score.total,9);
 const bad=await cli(dir,'--fix');
 assert.equal(bad.code,1);assert.match(bad.stderr,/Unknown harden argument --fix/);
});
test('repo-harden loads only by name in Claude Code and Codex',async()=>{
 const skill=await readFile(join(CODE_ROOT,'tools/agents/skills/repo-harden/SKILL.md'),'utf8');
 assert.match(skill.split('---')[1],/^disable-model-invocation: true$/m);
 const yaml=await readFile(join(CODE_ROOT,'tools/agents/skills/repo-harden/agents/openai.yaml'),'utf8');
 assert.match(yaml,/^policy:\n {2}allow_implicit_invocation: false$/m);
});
// Review round 1 regressions (Antigravity gemini-4-neon, 2026-12-15).
test('--write refuses a symlinked harden folder or output file and writes nothing outside (regression)',async()=>{
 const outside=await mkdtemp(join(tmpdir(),'harden-outside-'));
 const a=await repo({'README.md':'x\n'});
 await symlink(outside,join(a,'.agentic-harness'));
 await assert.rejects(harden(await harnessRoot([a]),a,{write:true}),/symlink/);
 assert.deepEqual(await readdir(outside),[]);
 const b=await repo({'README.md':'x\n'});
 await mkdir(join(b,HARDEN_DIR),{recursive:true});
 await symlink(join(outside,'victim.sh'),join(b,HARDEN_DIR,'verify.sh'));
 await symlink(join(outside,'dangling.jsonl'),join(b,HARDEN_DIR,'lessons.jsonl'));
 await assert.rejects(harden(await harnessRoot([b]),b,{write:true}),/symlink/);
 assert.deepEqual(await readdir(outside),[]);
});
test('the scan skips tracked symlinks and oversized files (regression)',async()=>{
 const outside=await mkdtemp(join(tmpdir(),'harden-outside-'));
 await writeFile(join(outside,'x.ts'),SUPPRESSED);
 const dir=await repo({'README.md':'x\n','big.ts':SUPPRESSED+'x'.repeat(1_100_000)});
 await symlink(join(outside,'x.ts'),join(dir,'link.ts'));
 await run('git',['-C',dir,'add','-A']);await run('git',['-C',dir,'-c','user.name=t','-c','user.email=t@example.invalid','commit','-qm','link']);
 assert.equal((await scanRepo(dir)).suppressions.total,0);
});
test('ci is ok only when a found test command runs outside a comment (regression)',async()=>{
 const commented=await scanRepo(await repo({'package.json':JSON.stringify({scripts:{test:'node --test'}}),'.github/workflows/ci.yml':'steps:\n  # - run: npm test\n  - run: npm run build\n'}));
 assert.equal(commented.checks.find(c=>c.id==='ci')!.status,'fail');
 const placeholder=await scanRepo(await repo({'package.json':JSON.stringify({scripts:{test:'echo "Error: no test specified" && exit 1'}}),'.github/workflows/ci.yml':'steps:\n  - run: npm test\n'}));
 assert.equal(placeholder.checks.find(c=>c.id==='ci')!.status,'fail');
});
test('Bun, Rust and Go repos: commands, CI and lockfiles (regression)',async()=>{
 const bun=await scanRepo(await repo({'package.json':JSON.stringify({scripts:{test:'bun test',lint:'x'},dependencies:{a:'1'}}),'bun.lock':'{}','.github/workflows/ci.yml':'steps:\n  - run: bun test\n'}));
 assert.deepEqual(bun.commands.map(c=>c.command),['bun run test','bun run lint']);
 assert.equal(bun.checks.find(c=>c.id==='ci')!.status,'ok');
 const rust=await scanRepo(await repo({'Cargo.toml':'[package]\nname="x"\n','Cargo.lock':''}));
 assert.deepEqual(rust.commands.map(c=>c.command),['cargo test','cargo clippy -- -D warnings','cargo check']);
 assert.equal(rust.checks.find(c=>c.id==='lockfile')!.status,'ok');
 const stdlib=await scanRepo(await repo({'go.mod':'module x\n\ngo 1.23\n'}));
 assert.deepEqual(stdlib.commands.map(c=>c.command),['go test ./...','go vet ./...']);
 assert.equal(stdlib.checks.find(c=>c.id==='lockfile')!.status,'ok');
 const deps=await scanRepo(await repo({'go.mod':'module x\n\nrequire example.com/a v1.0.0\n'}));
 assert.equal(deps.checks.find(c=>c.id==='lockfile')!.status,'missing');
});
test('a package.json that is not an object is refused; blank or non-string scripts are no command (regression)',async()=>{
 await assert.rejects(scanRepo(await repo({'package.json':'null'})),/package\.json is not a JSON object/);
 await assert.rejects(scanRepo(await repo({'package.json':'[]'})),/package\.json is not a JSON object/);
 const r=await scanRepo(await repo({'package.json':JSON.stringify({scripts:{test:'   ',lint:123}})}));
 assert.equal(r.checks.find(c=>c.id==='tests')!.status,'missing');
 assert.equal(r.checks.find(c=>c.id==='lint')!.status,'missing');
});
test('--write refuses a work repo listed in the inventory; the CLI refuses unknown arguments (regression)',async()=>{
 const dir=await repo({'README.md':'x\n'});
 const root=await harnessRoot();
 await writeFile(join(root,'.state','repos.json'),JSON.stringify({schemaVersion:1,repos:[{path:dir,class:'work',install:false}]}));
 await assert.rejects(harden(root,dir,{write:true}),/not a personal repo/);
 assert.equal(await exists(join(dir,HARDEN_DIR)),false);
 const cli=(...a:string[])=>run(process.execPath,['--experimental-strip-types',join(CODE_ROOT,'src/cli.ts'),'--root',root,'harden',...a],{cwd:tmpdir(),env:{...process.env,HARNESS_ROOT:''}}).then(r=>({code:0,...r}),(e:{code:number;stdout:string;stderr:string})=>e);
 for(const extra of ['-w','extra-arg']){
  const r=await cli(dir,extra);
  assert.equal(r.code,1,extra);assert.match(r.stderr,/Unknown harden argument/);
 }
});

test('hard-linked verification output never changes an external file or its mode',async()=>{
 const dir=await repo(NODE),root=await harnessRoot([dir]),outside=join(root,'outside');
 await writeFile(outside,'preserve',{mode:0o600});
 await mkdir(join(dir,HARDEN_DIR),{recursive:true});
 await link(outside,join(dir,HARDEN_DIR,'verify.sh'));
 await assert.rejects(harden(root,dir,{write:true}),/hard link/);
 assert.equal(await readFile(outside,'utf8'),'preserve');
 assert.equal((await stat(outside)).mode&0o777,0o600);
 assert.deepEqual(await readdir(join(dir,HARDEN_DIR)),['verify.sh']);
});
test('a symlink replacing a tracked parent does not expose outside code',async()=>{
 const dir=await repo(NODE),root=await harnessRoot();
 await rename(join(dir,'src'),join(root,'outside'));
 await symlink(join(root,'outside'),join(dir,'src'));
 assert.equal((await scanRepo(dir)).suppressions.total,0);
});
test('CI requires executable test steps, not a workflow label or echo',async()=>{
 const file='.github/workflows/ci.yml',dir=await repo({...NODE,[file]:'name: npm test\nsteps:\n  - run: echo npm test\n'});
 assert.equal(status(await scanRepo(dir)).ci,'fail');
 await writeFile(join(dir,file),'steps:\n  - run: |\n      npm ci\n      npm test\n');
 assert.equal(status(await scanRepo(dir)).ci,'ok');
});
