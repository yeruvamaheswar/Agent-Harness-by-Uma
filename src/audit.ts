import {readFile,access,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {homedir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {activeVersion,current} from './core.ts';
import {verifyInstall,primaryTarget,unmanagedText} from './install.ts';
import {CODE_ROOT} from './env.ts';
import {cursorUserRules} from './manual-steps.ts';
import {repoVerify} from './repo.ts';
import {skillsStatus} from './skills.ts';

// Shared interface 2: the audit report. Reuses verifyInstall, cursorUserRules, skillsStatus, and repoVerify; also checks the installed plan builder.
export type Finding={scope:'release'|'host'|'skill'|'repo';target:string;code:string;expected:string|null;actual:string|null;detail:string;fix:string};
export type HostEntry={platform:string;kind:'managed-file'|'mcp'|'manual-confirm';version:string|null;expected:string|null;versionMatches:boolean;configurationVerified:boolean;manualNeeded?:boolean;confirmedAt?:string;overrides?:string[]};
export type SkillEntry={name:string;agentsState:string;claudeState:string;receipt:boolean;optional:boolean};
export type RepoEntry={path:string;class:string;install:boolean;expected:string|null;version:string|null;mode:string|null;configurationVerified:boolean;error:string|null};
export type AuditReport={schemaVersion:1;checkedAt:string;root:string;activeVersion:string|null;activeDigest:string|null;reposChecked:boolean;hosts:HostEntry[];skills:SkillEntry[];repos:RepoEntry[];findings:Finding[]};
export type AuditOptions={home?:string;source?:string;reposFile?:string};
type InventoryRepo={path:string;class:string;install:boolean;observedRelease:string|null};

// Skills that a host may lack without a finding. A present optional skill is still checked.
const OPTIONAL_SKILLS=['thread-continuity'];
const HOSTS:[string,HostEntry['kind']][]=[['claude','managed-file'],['codex','managed-file'],['antigravity','managed-file'],['cursor-files','mcp']];
const H='npm run harness --';
const sha256=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
const quote=(path:string)=>`'${path.replace(/'/g,"'\\''")}'`;

async function auditBuilder(home:string,source?:string):Promise<Finding|null> {
  const refPath=source?join(dirname(source),'bin','md-view.sh'):join(CODE_ROOT,'tools/agents/bin/md-view.sh');
  let expected:string;
  try {
    const refStat=await lstat(refPath);
    if(!refStat.isFile())return null;
    expected=sha256(await readFile(refPath));
  } catch {return null;}
  const installedPath=join(home,'.agents','bin','md-view.sh');
  const backup=quote(installedPath+'.bak');
  const fix=`test ! -e ${backup} && test ! -L ${backup} && mv ${quote(installedPath)} ${quote(installedPath+'.bak')} && cp ${quote(refPath)} ${quote(installedPath)}`;
  let st;
  try {st=await lstat(installedPath);}
  catch(e) {
    if(['ENOENT','ENOTDIR'].includes((e as NodeJS.ErrnoException).code??''))return null;
    return {scope:'host',target:'md-view.sh',code:'builder-unsafe',expected,actual:null,detail:`Installed plan builder ${installedPath} cannot be inspected: ${(e as Error).message}.`,fix};
  }
  if(st.isSymbolicLink()||!st.isFile()) {
    const kind=st.isSymbolicLink()?'symlink':st.isDirectory()?'directory':'non-file';
    return {scope:'host',target:'md-view.sh',code:'builder-unsafe',expected,actual:kind,detail:`Installed plan builder ${installedPath} is a ${kind}, expected a regular file.`,fix};
  }
  let actual:string;
  try {actual=sha256(await readFile(installedPath));}
  catch(e) {
    return {scope:'host',target:'md-view.sh',code:'builder-unsafe',expected,actual:'unreadable',detail:`Installed plan builder ${installedPath} cannot be read: ${(e as Error).message}.`,fix};
  }
  if(actual!==expected) {
    return {scope:'host',target:'md-view.sh',code:'builder-stale',expected,actual,detail:`Installed plan builder ${installedPath} differs from ${refPath} (expected ${expected.slice(0,12)}, actual ${actual.slice(0,12)}).`,fix};
  }
  return null;
}

export async function readRepoInventory(file:string):Promise<InventoryRepo[]> {
  let data:any;
  try {data=JSON.parse(await readFile(file,'utf8'));}
  catch(e) {throw new Error(`Cannot read repo inventory ${file}: ${(e as Error).message}`);}
  if(data?.schemaVersion!==1)throw new Error(`Repo inventory ${file}: schemaVersion must be 1.`);
  if(!Array.isArray(data.repos))throw new Error(`Repo inventory ${file}: repos must be an array.`);
  return data.repos.map((r:any,i:number)=>{
    if(typeof r?.path!=='string'||!r.path.startsWith('/')||typeof r.install!=='boolean')throw new Error(`Repo inventory ${file}: repos[${i}] needs an absolute path and a boolean install.`);
    return {path:r.path,class:String(r.class??'unknown'),install:r.install,observedRelease:typeof r.observedRelease==='string'?r.observedRelease:null};
  });
}

export async function auditHarness(root:string,options:AuditOptions={}):Promise<AuditReport> {
  const findings:Finding[]=[], find=(f:Finding)=>findings.push(f);
  const home=options.home??homedir(), skillOptions={home,...(options.source?{source:options.source}:{})};
  const version=await activeVersion(root).catch(()=>null);
  const active=version?await current(root).catch(()=>null):null;
  if(!active)find({scope:'release',target:'active',code:'no-active-release',expected:'an active release',actual:null,detail:`No readable active release in ${resolve(root)}.`,fix:`${H} activate VERSION`});
  const expected=active?.version??null;

  const hosts:HostEntry[]=[];
  for(const [platform,kind] of HOSTS) {
    let v:Awaited<ReturnType<typeof verifyInstall>>|null=null;
    try {v=await verifyInstall(root,platform);}
    catch(e) {
      const missing=(e as NodeJS.ErrnoException).code==='ENOENT';
      find({scope:'host',target:platform,code:missing?'missing-install':'host-error',expected,actual:null,detail:missing?`No install receipt for ${platform}.`:(e as Error).message,fix:`${H} install ${platform}`});
    }
    const versionMatches=!!v&&!!expected&&v.version===expected;
    hosts.push({platform,kind,version:v?.version??null,expected,versionMatches,configurationVerified:!!v?.configurationVerified,...(v?.overrides.length?{overrides:v.overrides}:{})});
    if(!v)continue;
    if(expected&&!versionMatches)find({scope:'host',target:platform,code:'version-mismatch',expected,actual:v.version,detail:`${platform} runs ${v.version}; the active release is ${expected}.`,fix:`${H} install ${platform}`});
    if(!v.configurationVerified)find({scope:'host',target:platform,code:'host-drift',expected,actual:v.version,detail:v.overrides.length?`An override file shadows the install: ${v.overrides.join(', ')}.`:`Installed files differ from the receipt: ${v.files.filter(f=>!f.matches).map(f=>f.path).join(', ')}.`,fix:`${H} install ${platform}`});
  }
  // Hand-added text outside the managed block: it costs tokens every turn and no release updates it.
  for(const h of hosts.filter(h=>h.kind==='managed-file'&&h.version!==null)) {
    const path=primaryTarget(h.platform,home); if(!path)continue;
    const extra=unmanagedText(await readFile(path,'utf8').catch(()=>''));
    if(!extra)continue;
    const headings=extra.split('\n').filter(l=>/^#{1,6} /.test(l)).map(l=>l.replace(/^#+ /,'')).join('; ')||'no headings';
    find({scope:'host',target:h.platform,code:'host-unmanaged-text',expected:null,actual:`${Buffer.byteLength(extra)} bytes`,detail:`${path} holds ${Buffer.byteLength(extra)} bytes outside the harness block (${headings}). Every session loads it, and no release can see or update it.`,fix:'Move it into a skill (loaded on demand) or into knowledge/core.md and publish a release; then remove it from the file.'});
  }
  // A repo in full mode on a machine whose Claude Code or Codex already has the global policy loads it twice.
  const globalPolicy=hosts.some(h=>['claude','codex'].includes(h.platform)&&h.version!==null);
  // No tool can read Cursor User Rules. The entry shows the user's own confirmation, not proof.
  const step=active?await cursorUserRules(root,active):null;
  hosts.push({platform:'cursor-user-rules',kind:'manual-confirm',version:step?.confirmedVersion??null,expected,versionMatches:!!step&&!step.needed,configurationVerified:!!step&&!step.needed,manualNeeded:step?.needed??true});
  if(!step||step.needed)find({scope:'host',target:'cursor-user-rules',code:'manual-step-needed',expected,actual:step?.confirmedVersion??null,detail:step?.instruction??'No active release to paste.',fix:`${H} confirm cursor-user-rules`});

  const builderFinding=await auditBuilder(home,options.source);
  if(builderFinding)find(builderFinding);

  const skills:SkillEntry[]=[];
  for(const s of await skillsStatus(root,[],skillOptions)) {
    const optional=OPTIONAL_SKILLS.includes(s.name), entry={name:s.name,agentsState:s.agents.state,claudeState:s.claude.state,receipt:s.receipt,optional};
    skills.push(entry);
    const absent=s.agents.state==='absent'&&s.claude.state==='absent';
    if(optional&&absent)continue;
    if(s.agents.state!=='current'||s.claude.state!=='linked') {
      const code=`skill-${s.agents.state==='current'?'link-'+s.claude.state:s.agents.state}`;
      find({scope:'skill',target:s.name,code,expected:'current + linked',actual:`${s.agents.state} + ${s.claude.state}`,detail:`${s.agents.path} is ${s.agents.state}; ${s.claude.path} is ${s.claude.state}.`,fix:`${H} skills install ${s.name}${['modified','unmanaged'].includes(s.agents.state)||s.claude.state==='other'?' --replace':''}`});
    }
  }

  const repos:RepoEntry[]=[];
  if(options.reposFile) {
    // A repo is checked when it should carry the block (install) or already carries one (scan saw a release, or a manifest exists), so a stale block in a repo not planned for install is still reported.
    for(const r of await readRepoInventory(options.reposFile)) {
      if(!r.install&&!r.observedRelease&&!await access(join(r.path,'.agentic-harness/manifest.json')).then(()=>true,()=>false))continue;
      const fix=`${H} repo install ${r.path}`;
      try {
        const v=await repoVerify(r.path) as Awaited<ReturnType<typeof repoVerify>>&{mode?:string};
        repos.push({path:r.path,class:r.class,install:r.install,expected,version:v.release.version,mode:v.mode??'full',configurationVerified:v.configurationVerified,error:null});
        if(globalPolicy&&(v.mode??'full')==='full')find({scope:'repo',target:r.path,code:'repo-duplicate-policy',expected:'pointer',actual:'full',detail:`${r.path} holds the full policy, and this machine's Claude Code or Codex also loads it globally, so each request carries it twice. Pointer mode keeps one copy in .agentic-harness/policy.md for agents without the global install.`,fix:`${H} repo install ${r.path} --pointer`});
        if(!v.configurationVerified)find({scope:'repo',target:r.path,code:'repo-drift',expected,actual:v.release.version,detail:`A Harness block differs from its receipt in ${r.path}.`,fix});
        if(expected&&v.release.version!==expected)find({scope:'repo',target:r.path,code:'repo-version-mismatch',expected,actual:v.release.version,detail:`${r.path} is on ${v.release.version}; the active release is ${expected}.`,fix});
      } catch(e) {
        const error=(e as Error).message;
        repos.push({path:r.path,class:r.class,install:r.install,expected,version:null,mode:null,configurationVerified:false,error});
        find({scope:'repo',target:r.path,code:'repo-error',expected,actual:null,detail:error,fix});
      }
    }
  }
  return {schemaVersion:1,checkedAt:new Date().toISOString(),root:resolve(root),activeVersion:expected,activeDigest:active?.digest??null,reposChecked:!!options.reposFile,hosts,skills,repos,findings};
}

// One line per finding, ending with the exact fix command.
export function formatAudit(r:AuditReport):string {
  return r.findings.map(f=>`${f.scope} ${f.target}: ${f.code}: ${f.detail} fix: ${f.fix}`.replace(/\s*\n\s*/g,' ')).join('\n')+(r.findings.length?'\n':'');
}
