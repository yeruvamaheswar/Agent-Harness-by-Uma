import { homedir } from 'node:os';
import { join, dirname, basename, isAbsolute, delimiter } from 'node:path';
import { readFile, mkdir, lstat, unlink, readdir, access, realpath, chmod, copyFile } from 'node:fs/promises';
import { atomic, saveJSON, json, current, readRelease, render, hash, inside } from './core.ts';
import { CODE_ROOT } from './env.ts';

const MARKERS={instructions:['<!-- BEGIN AGENTIC HARNESS -->','<!-- END AGENTIC HARNESS -->'],'codex-mcp':['# BEGIN AGENTIC HARNESS MCP','# END AGENTIC HARNESS MCP']} as const;
const MCP_KEY='agentic_harness';
const HOOK_SCRIPT='src/policy-hook.ts';
type Hook={command?:string};
const sh=(s:string)=>`'${s.replaceAll("'",`'\\''`)}'`;
// Only the exact command shape this installer writes is ours. A user's wrapper that mentions the script is not.
const WORD=String.raw`'(?:[^']|'\\'')*'`, OURS=new RegExp(String.raw`^${WORD} --experimental-strip-types ${WORD.slice(0,-1)}${HOOK_SCRIPT.replace('.',String.raw`\.`)}' --root ${WORD}$`);
const isOurHook=(h:Hook)=>OURS.test(h.command??'');
// Installs before the User Rules decision wrote the policy to ~/.cursor/rules/ under this name. Cursor then loaded the policy twice: from this file and from User Rules.
const RETIRED_RULE='pragmatic-engineer.mdc';
// process.execPath resolves symlinks, so a versioned Homebrew path breaks on upgrade; prefer a PATH entry that points at the running binary.
export async function nodeCommand(path=process.env.PATH??'',exec=process.execPath):Promise<string> {
  const real=await realpath(exec).catch(()=>exec);
  for(const dir of path.split(delimiter).filter(Boolean)){const candidate=join(dir,'node');if(await realpath(candidate).then(r=>r===real,()=>false))return candidate;}
  return exec;
}
// Pack markers must never contain a base marker as a substring.
export const packMarkers=(id:string)=>[`<!-- BEGIN AGENTIC HARNESS PACK ${id} -->`,`<!-- END AGENTIC HARNESS PACK ${id} -->`] as const;
// Pack IDs allow only lowercase letters, digits, single hyphens, and one slash, so this name maps back to exactly one ID.
export const PACK_FILE=/^agentic-harness-pack-([a-z0-9-]+)__([a-z0-9-]+)\.mdc$/;
export const packFile=(id:string)=>`agentic-harness-pack-${id.replace('/','__')}.mdc`;
// Base installs name Cursor "cursor-files"; pack manifests and receipts name it "cursor".
export const packPlatform=(platform:string)=>platform==='cursor-files'?'cursor':platform;
export type Receipt={platform:string;version:string;files:{path:string;hash:string;backup:string;existed:boolean;scope?:'claude-env'|'instructions'|'codex-mcp'|'cursor-mcp'|'cursor-hooks';ownedHash?:string}[];installedAt:string;verification:string};
// retired: the earlier Cursor rule file was removed and a copy saved. warnings: something the user must fix by hand. Neither is stored in the receipt.
export type InstallResult=Receipt&{retired?:{path:string;backup:string};warnings?:string[]};
// scope 'file' means the pack owns the whole file (Cursor); otherwise it owns one marker section.
export type PackReceipt={platform:string;pack:{id:string;version:string;digest:string};bytes:number;files:{path:string;ownedHash:string;backup:string;scope?:'file'}[];installedAt:string;verification:string};
export const packReceiptDir=(root:string,platform:string)=>join(root,'.state','installations','packs',platform);
export async function packReceipts(root:string,platform:string):Promise<PackReceipt[]> {
  const names=await readdir(packReceiptDir(root,platform)).catch(e=>{if((e as NodeJS.ErrnoException).code==='ENOENT')return [];throw e;});
  const receipts=await Promise.all(names.filter(n=>n.endsWith('.json')).map(n=>json<PackReceipt>(join(packReceiptDir(root,platform),n))));
  return receipts.sort((a,b)=>a.installedAt.localeCompare(b.installedAt));
}
// Text in a host instruction file that no harness marker owns. It loads every turn, and no release can see or update it.
export function unmanagedText(text:string):string {
  const [begin,end]=MARKERS.instructions;
  let rest=text;
  for(let a=rest.indexOf(begin);a>=0;a=rest.indexOf(begin)){const z=rest.indexOf(end,a);if(z<0)break;rest=rest.slice(0,a)+rest.slice(z+end.length);}
  return rest.replace(/<!-- BEGIN AGENTIC HARNESS PACK (\S+) -->[\s\S]*?<!-- END AGENTIC HARNESS PACK \1 -->/g,'').trim();
}
export function markers(scope:'instructions'|'codex-mcp') {
  return MARKERS[scope];
}
export function section(text:string,[begin,end]:readonly [string,string]):[number,number] {
  const a=text.indexOf(begin),b=text.indexOf(end);
  if(a<0||b<a||text.indexOf(begin,a+1)>=0||text.indexOf(end,b+1)>=0)throw new Error('Missing, malformed, or duplicate managed markers.');
  return [a,b+end.length];
}
const BASH_LIMIT='BASH_MAX_OUTPUT_LENGTH';
type ClaudeSettings=Record<string,unknown>&{env?:Record<string,unknown>};
function claudeSettings(text:string):ClaudeSettings {
  const object=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
  try {
    const value:unknown=JSON.parse(text.trim()||'{}');
    if(object(value)&&(value.env===undefined||object(value.env)))return value;
  } catch { /* Report the path without echoing settings. */ }
  throw new Error('Claude settings.json and its env must be JSON objects.');
}
function restoreLimit(text:string,original:string) {
  const settings=claudeSettings(text),prior=claudeSettings(original);
  if(settings.env?.[BASH_LIMIT]!=='8000')return text;
  if(prior.env&&Object.hasOwn(prior.env,BASH_LIMIT))settings.env[BASH_LIMIT]=prior.env[BASH_LIMIT];
  else delete settings.env[BASH_LIMIT];
  if(!prior.env&&!Object.keys(settings.env).length)delete settings.env;
  return JSON.stringify(settings,null,2)+'\n';
}
function owned(text:string,scope:Receipt['files'][number]['scope']) {
  if(scope==='claude-env')return JSON.stringify(claudeSettings(text).env?.[BASH_LIMIT]??null);
  if(scope==='cursor-mcp'){const servers=JSON.parse(text).mcpServers;return JSON.stringify(servers?.[MCP_KEY]);}
  if(scope==='cursor-hooks')return JSON.stringify((JSON.parse(text).hooks?.sessionStart??[]).filter(isOurHook));
  if(!scope)return text;
  return text.slice(...section(text,markers(scope)));
}
export function managed(existing:string, body:string) {
  const [BEGIN,END]=markers('instructions'), start=existing.indexOf(BEGIN), end=existing.indexOf(END);
  if ((start<0)!==(end<0) || (start>=0 && (end<start || existing.indexOf(BEGIN,start+1)>=0 || existing.indexOf(END,end+1)>=0))) throw new Error('Malformed or duplicate managed markers; resolve manually.');
  const block=`${MARKERS.instructions[0]}\n${body.trim()}\n${MARKERS.instructions[1]}`;
  return start<0 ? existing+(existing&&!existing.endsWith('\n')?'\n':'')+'\n'+block+'\n' : existing.slice(0,start)+block+existing.slice(end+END.length);
}
export const claudeHome=(home:string)=>home===homedir()?process.env.CLAUDE_CONFIG_DIR||join(home,'.claude'):join(home,'.claude');
export const codexHome=(home:string)=>home===homedir()?process.env.CODEX_HOME||join(home,'.codex'):join(home,'.codex');
export async function safeRead(path:string):Promise<{text:string;existed:boolean}> {
  try {if((await lstat(path)).isSymbolicLink()) throw new Error(`Refusing to overwrite symlink: ${path}`);return {text:await readFile(path,'utf8'),existed:true};}
  catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return {text:'',existed:false};throw e;}
}
const exists=(path:string)=>access(path).then(()=>true,e=>{if((e as NodeJS.ErrnoException).code==='ENOENT')return false;throw e;});
// Receipts store backups relative to the harness root. Older receipts stored absolute paths, which break when the harness folder moves.
export async function backupFile(root:string,backup:string) {
  if(!isAbsolute(backup))return inside(root,backup);
  if(await exists(backup))return backup;
  const at=backup.lastIndexOf('/.state/backups/'), moved=at<0?undefined:inside(root,backup.slice(at+1));
  if(moved&&await exists(moved))return moved;
  throw new Error(`Backup not found: ${backup}${moved?` (also checked ${moved})`:''}. Nothing was restored.`);
}
const previousReceipt=(root:string,platform:string)=>json<Receipt>(join(root,'.state','installations',platform+'.json')).catch(e=>{if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;});
// Only a rule file that the previous receipt lists is considered. text is set only while the file is a regular file that still matches that receipt.
async function retiredRule(root:string):Promise<{path:string;text?:string}|undefined> {
  const listed=(await previousReceipt(root,'cursor-files'))?.files.find(f=>basename(f.path)===RETIRED_RULE);
  if(!listed)return;
  const found=await lstat(listed.path).catch(e=>{if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;});
  if(!found)return;
  const text=found.isFile()?await readFile(listed.path,'utf8'):undefined;
  return {path:listed.path,text:text!==undefined&&hash(text)===listed.hash?text:undefined};
}
const INSTALLERS=['codex','claude','antigravity','cursor-files','generic'];
// The first file each installer writes. generic keeps the path in its receipt, so it has no fixed target.
export const primaryTarget=(platform:string,home:string)=>platform==='codex'?join(codexHome(home),'AGENTS.md'):platform==='claude'?join(claudeHome(home),'CLAUDE.md'):platform==='antigravity'?join(home,'.gemini','GEMINI.md'):platform==='cursor-files'?join(home,'.cursor','mcp.json'):undefined;
// keepOriginal: an automatic sync must not move the uninstall point. Uninstall still returns to the state before the harness.
export async function install(root:string,platform:string, home=homedir(), selected?:string, keepOriginal=false):Promise<InstallResult> {
  if(!INSTALLERS.includes(platform))throw new Error('Supported installers: codex, claude, antigravity, cursor-files, generic. Grok Bot requires profile setup; see docs/platforms.md.');
  const r=selected?await readRelease(root,selected):await current(root), output=render(r);
  const files:{path:string;text:string}[]=[];
  if(platform==='codex') {
    const path=primaryTarget(platform,home)!;
    files.push({path,text:managed((await safeRead(path)).text,output['codex/AGENTS.md'])});
    const config=join(codexHome(home),'config.toml');
    const previous=await safeRead(config);
    const [begin,end]=markers('codex-mcp');
    const block=`${MARKERS['codex-mcp'][0]}\n[mcp_servers.${MCP_KEY}]\ncommand = ${JSON.stringify(await nodeCommand())}\nargs = ["--experimental-strip-types", ${JSON.stringify(join(CODE_ROOT,'src/mcp.ts'))}, "--root", ${JSON.stringify(root)}]\n${MARKERS['codex-mcp'][1]}`;
    let next=previous.text;
    if(next.includes(begin)){
      const a=next.indexOf(begin),b=next.indexOf(end,a);
      if(b<0)throw new Error('Malformed harness MCP configuration.');
      next=next.slice(0,a)+block+next.slice(b+end.length);
    } else {
      if(new RegExp(`\\[mcp_servers\\.(?:"?${MCP_KEY}"?)\\]`).test(next))throw new Error('Existing harness MCP entry is unmanaged. Reconcile before installing.');
      next+='\n'+block+'\n';
    }
    files.push({path:config,text:next});
  } else if(platform==='claude') {
    const path=primaryTarget(platform,home)!;
    files.push({path,text:managed((await safeRead(path)).text,output['claude/CLAUDE.md'])});
    const config=join(claudeHome(home),'settings.json'),settings=claudeSettings((await safeRead(config)).text);
    settings.env={...settings.env,[BASH_LIMIT]:'8000'};
    files.push({path:config,text:JSON.stringify(settings,null,2)+'\n'});
  } else if(platform==='antigravity') {
    // Antigravity (agy) loads ~/.gemini/GEMINI.md. render() builds the block from release.json, so releases published before this platform need no antigravity/ folder.
    const path=primaryTarget(platform,home)!;
    files.push({path,text:managed((await safeRead(path)).text,output['antigravity/GEMINI.md'])});
  } else if(platform==='cursor-files') {
    // No tool can write Cursor User Rules (see manual-steps.ts), so a session hook sends the policy. This installer registers that hook and the MCP server.
    const mcpPath=primaryTarget(platform,home)!;
    const original=await safeRead(mcpPath);
    const config=original.text?JSON.parse(original.text):{};
    const command={command:await nodeCommand(),args:['--experimental-strip-types',join(CODE_ROOT,'src/mcp.ts'),'--root',root]};
    const old=config.mcpServers?.[MCP_KEY];
    if(old && ![CODE_ROOT,root].some(d=>JSON.stringify(old).includes(join(d,'src/mcp.ts'))))throw new Error('Existing harness MCP configuration points elsewhere.');
    const servers={...config.mcpServers};
    config.mcpServers={...servers,[MCP_KEY]:command};
    files.push({path:mcpPath,text:JSON.stringify(config,null,2)+'\n'});
    const hooksPath=join(home,'.cursor','hooks.json');
    const before=await safeRead(hooksPath);
    const settings=before.text?JSON.parse(before.text):{};
    const starts:Hook[]=settings.hooks?.sessionStart??[];
    if(starts.some(h=>isOurHook(h)&&![CODE_ROOT,root].some(d=>h.command!.includes(sh(join(d,HOOK_SCRIPT))))))throw new Error('Existing harness session hook points elsewhere.');
    const hook={command:`${sh(command.command)} --experimental-strip-types ${sh(join(CODE_ROOT,HOOK_SCRIPT))} --root ${sh(root)}`};
    files.push({path:hooksPath,text:JSON.stringify({...settings,version:settings.version??1,hooks:{...settings.hooks,sessionStart:[...starts.filter(h=>!isOurHook(h)),hook]}},null,2)+'\n'});
  } else {
    // Keep writing to the path of an existing installation so an upgrade never leaves an orphaned copy.
    const previous=await previousReceipt(root,'generic');
    files.push({path:previous?.files[0]?.path??join(home,'.config','agentic-harness','instructions.md'),text:output['generic/instructions.md']});
  }
  const id=new Date().toISOString().replace(/[:.]/g,'-');
  const receipt:Receipt={platform,version:r.version,files:[],installedAt:id,verification:platform==='cursor-files'?'MCP entry and session hook installed; delete the old User Rule once (status lists it under manualSteps); fresh-session behavior not yet verified':'files installed; fresh-session behavior not yet verified'};
  const rule=platform==='cursor-files'?await retiredRule(root):undefined, ruleBackup=join('.state','backups',platform,id,RETIRED_RULE);
  const earlier=keepOriginal||platform==='claude'?await previousReceipt(root,platform):null, before:{text:string;existed:boolean}[]=[];
  // Back up every target before making the first change.
  for(const [i,file] of files.entries()){
    const old=await safeRead(file.path),backup=join('.state','backups',platform,id,`${i}.txt`);
    await atomic(join(root,backup),old.text);
    before.push(old);
    // The first backup is carried forward only while the file is exactly what the harness last wrote. After a user edit, the new backup holds that edit.
    const limit=platform==='claude'&&i===1;
    const kept=earlier?.files.find(f=>f.path===file.path);
    const unchanged=kept&&old.existed&&hash(old.text)===kept.hash;
    const origin=unchanged?{backup:kept.backup,existed:kept.existed}:{backup,existed:old.existed};
    // Rebase the uninstall copy on unrelated edits without losing the pre-install limit.
    if(limit&&kept&&!unchanged&&old.existed&&owned(old.text,'claude-env')===owned(file.text,'claude-env')){
      const original=await readFile(await backupFile(root,kept.backup),'utf8');
      origin.backup=join('.state','backups',platform,id,'restore-settings.json');
      await atomic(join(root,origin.backup),restoreLimit(old.text,original));
    }
    const scope=limit?'claude-env':platform==='codex'?(i===0?'instructions':'codex-mcp'):platform==='claude'||platform==='antigravity'?'instructions':platform==='cursor-files'?(i===0?'cursor-mcp':'cursor-hooks'):undefined;
    receipt.files.push({path:file.path,hash:hash(file.text),...origin,scope,ownedHash:hash(owned(file.text,scope))});
  }
  if(rule?.text!==undefined)await atomic(join(root,ruleBackup),rule.text);
  const written:number[]=[];let removed=false;
  try {
    for(const [i,f] of files.entries()){await mkdir(dirname(f.path),{recursive:true});await atomic(f.path,f.text);written.push(i);}
    if(rule?.text!==undefined){await unlink(rule.path);removed=true;}
    await saveJSON(join(root,'.state','installations',platform+'.json'),receipt);
  } catch(e) {
    if(removed)await atomic(rule!.path,rule!.text!);
    for(const i of written.reverse()){const f=files[i];if(before[i].existed)await atomic(f.path,before[i].text);else await unlink(f.path);}
    throw e;
  }
  if(!rule)return receipt;
  return rule.text!==undefined?{...receipt,retired:{path:rule.path,backup:ruleBackup}}
    :{...receipt,warnings:[`${rule.path} changed after the harness installed it, so it was left in place. Cursor now loads the policy twice: from this file and from the session hook. Remove the file by hand.`]};
}
export type Synced={platform:string;version?:string;warnings?:string[];skipped?:string;error?:string;updated?:string[];backup?:string};
// The shared plan-page builder (~/.agents/bin/md-view.sh and its template) follows the repo copy on every sync, so a
// release needs no manual copy. Only a builder that is already installed is updated, as audit's builder check reads it.
// Each changed file is first copied to .state/backups/plan-builder/<time>/; a symlink or other non-file is never
// written through. Nothing to do returns no entry.
export const BUILDER_FILES=['md-view.sh','md-view.template.html'];
export async function syncBuilder(root:string,home=homedir(),sourceBin=join(CODE_ROOT,'tools','agents','bin')):Promise<Synced|undefined> {
  const platform='plan-builder', bin=join(home,'.agents','bin'), id=new Date().toISOString().replace(/[:.]/g,'-'), backupDir=join('.state','backups',platform,id);
  const plan:{name:string;from:string;to:string;mode:number}[]=[];
  try {
    for(const name of BUILDER_FILES) {
      const from=join(sourceBin,name), to=join(bin,name);
      const src=await lstat(from).catch(()=>undefined);
      if(!src?.isFile())continue;
      const dst=await lstat(to).catch(e=>{if(['ENOENT','ENOTDIR'].includes((e as NodeJS.ErrnoException).code??''))return undefined;throw e;});
      if(!dst)continue;
      if(!dst.isFile())return {platform,skipped:`${to} is a ${dst.isSymbolicLink()?'symlink':'non-file'}, so it was not updated. Replace it with a regular file, then run activate again.`};
      if(hash(await readFile(from,'utf8'))!==hash(await readFile(to,'utf8')))plan.push({name,from,to,mode:src.mode&0o777});
    }
    if(!plan.length)return undefined;
    // Back up every changed file before the first write.
    await mkdir(join(root,backupDir),{recursive:true});
    for(const f of plan)await copyFile(f.to,join(root,backupDir,f.name));
    for(const f of plan){await atomic(f.to,await readFile(f.from,'utf8'));await chmod(f.to,f.mode);}
    return {platform,updated:plan.map(f=>f.to),backup:backupDir};
  } catch(e) { return {platform,error:(e as Error).message}; }
}
// Re-installs the active release on every platform this harness root already installed, so a release change needs no second command.
// One platform that fails does not stop the others; the caller reports each result.
export async function syncInstalls(root:string,home=homedir()):Promise<Synced[]> {
  const names=await readdir(join(root,'.state','installations')).catch(e=>{if((e as NodeJS.ErrnoException).code==='ENOENT')return [] as string[];throw e;});
  const results:Synced[]=[];
  for(const platform of INSTALLERS.filter(p=>names.includes(p+'.json'))) {
    try {
      const listed=(await previousReceipt(root,platform))!.files.map(f=>f.path), target=primaryTarget(platform,home);
      // A shell with another CODEX_HOME or CLAUDE_CONFIG_DIR must not create a second copy somewhere else.
      if(target&&!listed.includes(target)){results.push({platform,skipped:`Installed at ${listed.join(', ')}, but this shell resolves ${target}. Run install ${platform} to move it.`});continue;}
      const r=await install(root,platform,home,undefined,true);
      results.push({platform,version:r.version,...(r.warnings?{warnings:r.warnings}:{})});
    } catch(e) { results.push({platform,error:(e as Error).message}); }
  }
  const builder=await syncBuilder(root,home);
  if(builder)results.push(builder);
  return results;
}
export async function verifyInstall(root:string,platform:string) {
  const r=await json<Receipt>(join(root,'.state','installations',platform+'.json'));
  const files=await Promise.all(r.files.map(async f=>{
    try{const s=await readFile(f.path,'utf8');return {path:f.path,matches:hash(owned(s,f.scope))===(f.ownedHash??f.hash),wholeFileUnchanged:hash(s)===f.hash};}
    catch{return {path:f.path,matches:false,wholeFileUnchanged:false};}
  }));
  let overrides:string[]=[];
  if(platform==='codex') {
    const p=join(dirname(r.files[0].path),'AGENTS.override.md');
    if((await safeRead(p)).existed)overrides.push(p);
  }
  return {platform,version:r.version,files,overrides,configurationVerified:files.every(f=>f.matches)&&overrides.length===0,behaviorVerified:false,note:r.verification,packs:await verifyPacks(root,packPlatform(platform))};
}
export async function verifyPacks(root:string,platform:string) {
  return Promise.all((await packReceipts(root,platform)).map(async p=>{
    const f=p.files[0];let matches=false;
    try{const s=await readFile(f.path,'utf8');matches=hash(f.scope==='file'?s:s.slice(...section(s,packMarkers(p.pack.id))))===f.ownedHash;}catch{}
    return {...p.pack,path:f.path,configurationVerified:matches,behaviorVerified:false};
  }));
}
export async function uninstall(root:string,platform:string) {
  const packs=await packReceipts(root,packPlatform(platform));
  if(packs.length)throw new Error(`Remove packs first: ${packs.map(p=>`pack remove ${p.pack.id} --platform ${packPlatform(platform)}`).join('; ')}`);
  const r=await json<Receipt>(join(root,'.state','installations',platform+'.json'));
  const currentFiles=await Promise.all(r.files.map(f=>safeRead(f.path)));
  for(const [i,f] of r.files.entries()) if(f.scope!=='claude-env'&&(!currentFiles[i].existed||hash(currentFiles[i].text)!==f.hash))throw new Error('Installed file changed since installation. Refusing to overwrite newer user changes.');
  // Read every backup before the first write, so a missing backup leaves all targets untouched.
  const backups=await Promise.all(r.files.map(async f=>f.existed?readFile(await backupFile(root,f.backup),'utf8'):undefined));
  for(const [i,f] of r.files.entries()){
    const now=currentFiles[i];
    if(f.scope==='claude-env'&&hash(now.text)!==f.hash)
      backups[i]=now.existed?restoreLimit(now.text,backups[i]??''):undefined;
  }
  for(const [i,f] of r.files.entries()){if(!currentFiles[i].existed)continue;const text=backups[i];if(text!==undefined)await atomic(f.path,text);else await unlink(f.path);}
  await unlink(join(root,'.state','installations',platform+'.json'));
  return {restored:true,platform};
}
