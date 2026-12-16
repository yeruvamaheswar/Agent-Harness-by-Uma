import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, mkdir, access, realpath, chmod, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { readRepoInventory } from './audit.ts';
import { INVENTORY } from './repo-sync.ts';
import { suppressionHits } from './hygiene.ts';

// harness harden: a deterministic, read-only scan of one repo's verification setup. It runs no repo code.
// With --write it writes only .agentic-harness/harden/: report.md, report.json, verify.sh, and lessons.jsonl when missing.
const run=promisify(execFile);
export const HARDEN_DIR='.agentic-harness/harden';
export type Status='ok'|'missing'|'fail';
export type Check={id:string;title:string;target:'required'|'recommended';status:Status;detail:string;fix?:string};
export type Command={kind:'test'|'lint'|'typecheck';stack:string;command:string};
export type HardenReport={schemaVersion:1;repo:string;scannedAt:string;stack:string[];commands:Command[];checks:Check[];suppressions:{total:number;files:{path:string;count:number}[]};score:{ok:number;total:number}};

const CODE=/\.(ts|tsx|js|jsx|mjs|cjs|py|sh)$/;
const SECRET=/(^|\/)(\.env(\.(?!example$|sample$|template$|dist$)[^/]+)?|[^/]+\.(pem|key|p12|pfx)|id_(rsa|dsa|ecdsa|ed25519)|credentials\.json|service-account[^/]*\.json)$/i;
const LOCKS:Record<string,string[]>={node:['package-lock.json','pnpm-lock.yaml','yarn.lock','bun.lockb','bun.lock'],python:['uv.lock','poetry.lock','Pipfile.lock','pdm.lock'],rust:['Cargo.lock'],go:['go.sum']};
const MAX_BYTES=1_000_000;

// Only a regular file of at most MAX_BYTES is read: a tracked symlink may point outside the repo or at a device.
async function text(repo:string,file:string):Promise<string|undefined> {
  try {
    let parent=repo;
    for(const part of file.split('/').slice(0,-1)){
      parent=join(parent,part);
      if(!(await lstat(parent)).isDirectory())return undefined;
    }
    const st=await lstat(join(repo,file));
    if(!st.isFile()||st.size>MAX_BYTES)return undefined;
    const t=await readFile(join(repo,file),'utf8');return t.includes('\0')?undefined:t;
  }
  catch(e) {if(['ENOENT','EISDIR','ELOOP','ENOTDIR'].includes((e as NodeJS.ErrnoException).code??''))return undefined;throw e;}
}
async function gitRoot(path:string):Promise<string> {
  try {return (await run('git',['-C',path,'rev-parse','--show-toplevel'])).stdout.trim();}
  catch {throw new Error(`${path} is not a Git repository. harden scans tracked files only.`);}
}
const tracked=async(repo:string)=>(await run('git',['-C',repo,'ls-files','-z'],{maxBuffer:64*1024*1024})).stdout.split('\0').filter(Boolean);

type Pkg=Record<string,unknown>;
const isObject=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
function nodeCommands(pkg:Pkg,files:Set<string>):Command[] {
  const runner=files.has('pnpm-lock.yaml')?'pnpm':files.has('yarn.lock')?'yarn':files.has('bun.lock')||files.has('bun.lockb')?'bun':'npm', out:Command[]=[];
  const s=isObject(pkg.scripts)?pkg.scripts:{}, has=(name:string)=>typeof s[name]==='string'&&(s[name] as string).trim().length>0;
  // npm and bun run scripts with "run"; "bun test" would start Bun's own runner instead of the test script.
  const script=(name:string)=>runner==='bun'||runner==='npm'&&name!=='test'?`${runner} run ${name}`:`${runner} ${name}`;
  if(has('test')&&!/no test specified/.test(s.test as string))out.push({kind:'test',stack:'node',command:script('test')});
  if(has('lint'))out.push({kind:'lint',stack:'node',command:script('lint')});
  if(has('typecheck'))out.push({kind:'typecheck',stack:'node',command:script('typecheck')});
  else if(files.has('tsconfig.json'))out.push({kind:'typecheck',stack:'node',command:'npx tsc --noEmit'});
  return out;
}
function pythonCommands(pyproject:string,files:Set<string>,list:string[]):Command[] {
  const out:Command[]=[];
  if(/\[tool\.pytest/.test(pyproject)||files.has('pytest.ini')||list.some(f=>/(^|\/)(conftest|test_[^/]*|[^/]*_test)\.py$/.test(f)))out.push({kind:'test',stack:'python',command:'python -m pytest'});
  if(/\[tool\.ruff/.test(pyproject)||files.has('ruff.toml')||files.has('.ruff.toml'))out.push({kind:'lint',stack:'python',command:'ruff check .'});
  if(/\[tool\.mypy/.test(pyproject)||files.has('mypy.ini'))out.push({kind:'typecheck',stack:'python',command:'mypy .'});
  else if(/\[tool\.pyright/.test(pyproject)||files.has('pyrightconfig.json'))out.push({kind:'typecheck',stack:'python',command:'pyright'});
  return out;
}

// Recognize common CI command fields and their indented script bodies, never labels.
function ciCommands(yaml:string):string[] {
  const commands:string[]=[];
  let block:number|undefined;
  for(const raw of yaml.split('\n')){
    const line=raw.replace(/(^|\s)#.*$/,'').trimEnd();
    if(!line)continue;
    const indent=line.length-line.trimStart().length;
    if(block!==undefined&&indent<=block)block=undefined;
    const field=line.match(/^\s*(?:-\s+)?(?:run|script|command):\s*(.*)$/);
    if(!field&&block===undefined)continue;
    const value=field?field[1]:line.trim().replace(/^-\s+/,'');
    if(field)block=/^(?:[|>][+-]?)?$/.test(value)?indent:undefined;
    if(value)commands.push(...value.replace(/^(['"])(.*)\1$/,'$2').split(/\s*(?:&&|;)\s*/));
  }
  return commands;
}

export async function scanRepo(path:string,now=new Date()):Promise<HardenReport> {
  const repo=await gitRoot(path), list=await tracked(repo), files=new Set(list);
  const stack:string[]=[], commands:Command[]=[], noDeps:string[]=[];
  if(files.has('package.json')){
    stack.push('node');
    let pkg:unknown;
    try{pkg=JSON.parse(await text(repo,'package.json')??'{}');}catch{throw new Error(`${repo}/package.json is not valid JSON.`);}
    if(!isObject(pkg))throw new Error(`${repo}/package.json is not a JSON object.`);
    commands.push(...nodeCommands(pkg,files));
    // A package with no dependencies installs nothing, so it needs no lockfile.
    if(!['dependencies','devDependencies','optionalDependencies','peerDependencies'].some(k=>isObject(pkg[k])&&Object.keys(pkg[k]).length))noDeps.push('node');
  }
  if(['pyproject.toml','requirements.txt','setup.py'].some(f=>files.has(f))){stack.push('python');commands.push(...pythonCommands(await text(repo,'pyproject.toml')??'',files,list));}
  if(files.has('Cargo.toml')){stack.push('rust');commands.push({kind:'test',stack:'rust',command:'cargo test'},{kind:'lint',stack:'rust',command:'cargo clippy -- -D warnings'},{kind:'typecheck',stack:'rust',command:'cargo check'});}
  if(files.has('go.mod')){
    stack.push('go');commands.push({kind:'test',stack:'go',command:'go test ./...'},{kind:'lint',stack:'go',command:'go vet ./...'});
    // Go writes go.sum only for modules with requirements.
    if(!/^\s*require\b/m.test(await text(repo,'go.mod')??''))noDeps.push('go');
  }

  const has=(kind:Command['kind'])=>commands.filter(c=>c.kind===kind);
  const checks:Check[]=[];
  const add=(c:Check)=>checks.push(c);
  const tests=has('test');
  add({id:'tests',title:'Test command',target:'required',status:tests.length?'ok':'missing',detail:tests.map(c=>c.command).join('; ')||'No test command found.',fix:tests.length?undefined:'Add a test runner and one test of the main path.'});
  const types=has('typecheck');
  add({id:'typecheck',title:'Type check',target:'recommended',status:types.length?'ok':'missing',detail:types.map(c=>c.command).join('; ')||'No type check found.',fix:types.length?undefined:'Add a type check script (tsc --noEmit, mypy, or pyright).'});
  const lints=has('lint');
  add({id:'lint',title:'Lint',target:'recommended',status:lints.length?'ok':'missing',detail:lints.map(c=>c.command).join('; ')||'No lint command found.',fix:lints.length?undefined:'Add a lint script.'});

  const ci=list.filter(f=>/^\.github\/workflows\/[^/]+\.ya?ml$/.test(f)||f==='.gitlab-ci.yml'||f==='.circleci/config.yml');
  const scripts=await Promise.all(ci.map(async f=>ciCommands(await text(repo,f)??'')));
  const ciRunsTests=tests.length>0&&scripts.flat().some(cmd=>
    tests.some(c=>cmd===c.command||cmd.startsWith(c.command+' '))||
    /^(?:(?:npm|pnpm|yarn|bun) (?:run )?test|(?:python3? -m )?pytest|cargo test|go test)(?:\s|$)/.test(cmd));
  add({id:'ci',title:'CI runs the tests',target:'required',status:!ci.length?'missing':ciRunsTests?'ok':'fail',detail:ci.length?`${ci.join(', ')}${ciRunsTests?'':': no test command found in CI'}`:'No CI workflow found.',fix:ci.length&&ciRunsTests?undefined:'Add a CI workflow that runs the test command on every push and pull request.'});

  const wantLocks=stack.filter(s=>LOCKS[s]&&!noDeps.includes(s)), missingLocks=wantLocks.filter(s=>!LOCKS[s].some(f=>files.has(f)));
  add({id:'lockfile',title:'Lockfile committed',target:'required',status:!wantLocks.length?'ok':missingLocks.length?'missing':'ok',detail:!wantLocks.length?(noDeps.length?'No dependencies to lock.':'No package manager found.'):missingLocks.length?`No lockfile for ${missingLocks.join(', ')}.`:'Lockfile present.',fix:missingLocks.length?'Commit the lockfile so installs are reproducible.':undefined});

  const secrets=list.filter(f=>SECRET.test(f));
  add({id:'secrets',title:'No secret files tracked',target:'required',status:secrets.length?'fail':'ok',detail:secrets.length?`Tracked: ${secrets.slice(0,10).join(', ')}${secrets.length>10?` and ${secrets.length-10} more`:''}`:'None tracked.',fix:secrets.length?'Rotate the secrets, remove the files from Git, and add them to .gitignore.':undefined});

  const hits:{path:string;count:number}[]=[];
  for(const f of list.filter(f=>CODE.test(f))){const t=await text(repo,f);if(!t)continue;const n=t.split('\n').filter(l=>suppressionHits(l).length).length;if(n)hits.push({path:f,count:n});}
  hits.sort((a,b)=>b.count-a.count||a.path.localeCompare(b.path));
  const total=hits.reduce((a,h)=>a+h.count,0);
  add({id:'suppressions',title:'No type or lint suppressions',target:'recommended',status:total?'fail':'ok',detail:total?`${total} in ${hits.length} files`:'None found.',fix:total?'Type the values or fix the lint findings, then remove each suppression; add a check that fails on new ones.':undefined});

  const instructions=['AGENTS.md','CLAUDE.md'].filter(f=>files.has(f));
  add({id:'agent-instructions',title:'Agent instructions',target:'recommended',status:instructions.length?'ok':'missing',detail:instructions.join(', ')||'No AGENTS.md or CLAUDE.md.',fix:instructions.length?undefined:'Run harness repo install PATH.'});
  const kit=files.has(`${HARDEN_DIR}/verify.sh`);
  add({id:'verify-kit',title:'One verify command',target:'recommended',status:kit?'ok':'missing',detail:kit?`${HARDEN_DIR}/verify.sh`:'No verify kit committed.',fix:kit?undefined:'Commit .agentic-harness/harden/verify.sh; harness harden PATH --write creates it.'});

  return {schemaVersion:1,repo,scannedAt:now.toISOString(),stack,commands,checks,suppressions:{total,files:hits.slice(0,10)},score:{ok:checks.filter(c=>c.status==='ok').length,total:checks.length}};
}

const cell=(s:string)=>s.replace(/\|/g,'\\|').replace(/\n/g,' ');
export function renderReport(r:HardenReport):string {
  const open=r.checks.filter(c=>c.status!=='ok').sort((a,b)=>(a.target===b.target?0:a.target==='required'?-1:1));
  return [`# Harden report`,'',`Repo: \`${r.repo}\``,`Scanned: ${r.scannedAt}`,`Stack: ${r.stack.join(', ')||'unknown'}`,`Score: ${r.score.ok} of ${r.score.total} checks ok`,'',
    '| Check | Target | Status | Detail | Fix |','| --- | --- | --- | --- | --- |',
    ...r.checks.map(c=>`| ${cell(c.title)} | ${c.target} | ${c.status} | ${cell(c.detail)} | ${cell(c.fix??'')} |`),'',
    '## Verify commands','',...(r.commands.length?r.commands.map(c=>`- ${c.kind} (${c.stack}): \`${c.command}\``):['- None found.']),'',
    ...(r.suppressions.files.length?['## Suppressions by file','',...r.suppressions.files.map(f=>`- \`${f.path}\`: ${f.count}`),'']:[]),
    '## Proposed slices','',...(open.length?open.map((c,i)=>`${i+1}. ${c.title} (${c.target}): ${c.fix??c.detail}`):['None. Every check is ok.']),''].join('\n');
}
const quote=(s:string)=>`'${s.replaceAll("'",`'\\''`)}'`;
export function renderVerify(r:HardenReport):string {
  const lines=['#!/bin/sh','# Generated by harness harden. Runs this repo\'s checks and stops at the first failure.','set -e','cd "$(dirname "$0")/../.."'];
  if(!r.commands.length)return [...lines,`echo ${quote('No checks found. See .agentic-harness/harden/report.md.')}`,'exit 1',''].join('\n');
  for(const c of r.commands)lines.push(`echo ${quote(`== ${c.kind}: ${c.command}`)}`,c.command);
  return [...lines,"echo '== all checks passed'",''].join('\n');
}
// One JSON object per line, so lessons from many repos can be queried together: {"date":"YYYY-MM-DD","failed":"...","check":"..."}.
export const LESSONS_FILE='lessons.jsonl';

async function listed(root:string,repo:string):Promise<boolean> {
  const file=join(root,INVENTORY);
  try {await access(file);} catch {return false;}
  const real=await realpath(repo);
  for(const r of await readRepoInventory(file))if(r.class==='personal'&&await realpath(r.path).then(p=>p===real,()=>false))return true;
  return false;
}
export async function harden(root:string,path:string,options:{write?:boolean;allowWorkRepo?:boolean}={}) {
  const report=await scanRepo(path);
  if(!options.write)return {report,written:[] as string[]};
  if(!options.allowWorkRepo&&!await listed(root,report.repo))throw new Error(`${report.repo} is not a personal repo in ${INVENTORY}. Scan without --write, or add --allow-work-repo after the owner approves. Nothing was written.`);
  const dir=join(report.repo,HARDEN_DIR), written:string[]=[];
  // Every write stays inside the harden folder: no part of the path, and no output file, may be a symlink.
  const kind=(p:string)=>lstat(p).then(st=>st.isSymbolicLink()?'symlink':st.isDirectory()?'dir':!st.isFile()?'special file':st.nlink>1?'hard link':'file',e=>{if((e as NodeJS.ErrnoException).code==='ENOENT')return 'none';throw e;});
  for(const part of [join(report.repo,'.agentic-harness'),dir]){
    const k=await kind(part);
    if(k!=='none'&&k!=='dir')throw new Error(`${part} is a ${k}, not a folder. Nothing was written.`);
  }
  const outputs=['report.md','report.json','verify.sh',LESSONS_FILE];
  for(const name of outputs){
    const k=await kind(join(dir,name));
    if(k!=='none'&&k!=='file')throw new Error(`${join(dir,name)} is a ${k}. Nothing was written.`);
  }
  await mkdir(dir,{recursive:true});
  if(await realpath(dir)!==join(await realpath(report.repo),HARDEN_DIR))throw new Error(`${dir} resolves outside the repo. Nothing was written.`);
  const put=async(name:string,body:string)=>{await writeFile(join(dir,name),body);written.push(`${HARDEN_DIR}/${name}`);};
  await put('report.md',renderReport(report));
  await put('report.json',JSON.stringify(report,null,2)+'\n');
  await put('verify.sh',renderVerify(report));
  await chmod(join(dir,'verify.sh'),0o755);
  // wx: create the ledger only when absent, and never through a link.
  await writeFile(join(dir,LESSONS_FILE),'',{flag:'wx'}).then(()=>written.push(`${HARDEN_DIR}/${LESSONS_FILE}`),e=>{if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;});
  return {report,written};
}
