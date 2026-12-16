import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { readFile, mkdir, unlink } from 'node:fs/promises';
import { atomic, saveJSON, json, hash } from './core.ts';
import { CODE_ROOT } from './env.ts';
import { claudeHome, safeRead, backupFile, nodeCommand } from './install.ts';
import { PIXEL_MATCHER } from './pixel-guard.ts';

// Tune features are opt-in Claude Code settings that cut token cost. Each is off until tune install claude --with ID,
// and the receipt keeps the choice. They are not safety controls; controls/controls.json holds those.
export type ClaudeHook={event:'PreToolUse';matcher:string;command:string};
export type Feature={id:string;why:string;hooks:ClaudeHook[];env?:Record<string,string>};
export const FEATURES:Feature[]=[
  {id:'pixel-guard',why:'Screenshots in the lead session are re-read on every later turn. A PreToolUse hook denies image tools in the lead and asks for a subagent; subagents are not affected.',
    hooks:[{event:'PreToolUse',matcher:PIXEL_MATCHER,command:'{NODE} --experimental-strip-types {CODE_ROOT}/src/pixel-guard-hook.ts'}]},
  // Claude Code writes Bash output over BASH_MAX_OUTPUT_LENGTH characters to tool-results/<id>.txt and returns the path, the size
  // and the first 2 KB (observed 2026-12-15, 2.1.348; default 30000). 8000 is near the lead p95 (9,510 chars over 200 sessions).
  {id:'bash-offload',why:'Large Bash output stays in a file: the session gets its path, size and first 2 KB instead of up to 30,000 characters. Sets env BASH_MAX_OUTPUT_LENGTH to 8000.',
    hooks:[],env:{BASH_MAX_OUTPUT_LENGTH:'8000'}},
];
export type TuneReceipt={platform:'claude';path:string;enabled:string[];sourceHash:string;hooks:ClaudeHook[];ownedHooks:ClaudeHook[];env?:Record<string,string>;ownedEnv?:Record<string,string>;hash:string;backup:string;existed:boolean;restorable?:boolean;installedAt:string;verification:string};
const receiptPath=(root:string)=>join(root,'.state','installations','tune-claude.json');
const supported=(platform:string)=>{if(platform!=='claude')throw new Error('Supported tune platforms: claude.');};
const previous=(root:string)=>json<TuneReceipt>(receiptPath(root)).catch(e=>{if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;});
const sh=(s:string)=>`'${s.replaceAll("'",`'\\''`)}'`;
const chosen=(features:Feature[],enabled:string[])=>features.filter(f=>enabled.includes(f.id));
export const sourceHash=(features:Feature[],enabled:string[])=>hash(JSON.stringify(chosen(features,enabled)));

// The set after this install: the recorded set, plus --with, minus --without.
export function enabledFeatures(features:Feature[],recorded:string[]=[],add:string[]=[],remove:string[]=[]):string[] {
  for(const id of [...add,...remove])if(!features.some(f=>f.id===id))throw new Error(`Unknown tune feature ${id}. Run tune list.`);
  return [...new Set([...recorded,...add])].filter(id=>!remove.includes(id)&&features.some(f=>f.id===id)).sort();
}
// Each word of a hook command that holds {NODE}, {CODE_ROOT} or {HARNESS_ROOT} is filled in and shell-quoted.
export function resolveHooks(features:Feature[],enabled:string[],root:string,node:string,code=CODE_ROOT):ClaudeHook[] {
  const fill=(word:string)=>/\{(NODE|CODE_ROOT|HARNESS_ROOT)\}/.test(word)?sh(word.replaceAll('{NODE}',node).replaceAll('{CODE_ROOT}',code).replaceAll('{HARNESS_ROOT}',root)):word;
  return chosen(features,enabled).flatMap(f=>f.hooks.map(h=>({...h,command:h.command.split(' ').map(fill).join(' ')})));
}
type HookEntry={type?:string;command?:string};
type HookGroup={matcher?:string;hooks?:HookEntry[]};
type Settings={hooks?:Record<string,HookGroup[]>;env?:Record<string,unknown>;[key:string]:unknown};
export const wantedEnv=(features:Feature[],enabled:string[])=>Object.assign({},...chosen(features,enabled).map(f=>f.env??{})) as Record<string,string>;
// Removes an owned env value only while it still holds the value this install wrote.
const isObject=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
// An env object this removal empties goes too; an env the user left empty, or not an object, stays as it is.
export function stripEnv(s:Settings,owned:Record<string,string>={}):Settings {
  if(!isObject(s.env))return s;
  let removed=false;
  for(const [k,v] of Object.entries(owned))if(s.env[k]===v){delete s.env[k];removed=true;}
  if(removed&&!Object.keys(s.env).length)delete s.env;
  return s;
}
function parse(text:string,path:string):Settings {
  if(!text.trim())return {};
  try{const v=JSON.parse(text);if(!v||typeof v!=='object'||Array.isArray(v))throw 0;return v;}
  catch{throw new Error(`${path} is not a JSON object. Nothing was written.`);}
}
const groups=(s:Settings,event:string):HookGroup[]=>Array.isArray(s.hooks?.[event])?s.hooks![event]:[];
export const hasHook=(s:Settings,h:ClaudeHook)=>groups(s,h.event).some(g=>g?.matcher===h.matcher&&Array.isArray(g.hooks)&&g.hooks.some(x=>x?.command===h.command));
// Removes only the hook entries this install added; a group the user also uses keeps the user's entries.
export function stripHooks(s:Settings,owned:ClaudeHook[]):Settings {
  for(const h of owned){
    if(!Array.isArray(s.hooks?.[h.event]))continue;
    // Only a group this hook emptied goes; other groups stay as they are, empty or not.
    const kept=s.hooks![h.event].flatMap(g=>{
      if(g?.matcher!==h.matcher||!Array.isArray(g.hooks)||!g.hooks.some(x=>x?.command===h.command))return [g];
      const rest=g.hooks.filter(x=>x?.command!==h.command);
      return rest.length?[{...g,hooks:rest}]:[];
    });
    if(kept.length)s.hooks![h.event]=kept;else delete s.hooks![h.event];
  }
  if(s.hooks&&!Object.keys(s.hooks).length)delete s.hooks;
  return s;
}

export async function tuneInstall(root:string,platform:string,choice:{with?:string[];without?:string[]}={},home=homedir(),features=FEATURES) {
  supported(platform);
  const old=await previous(root), enabled=enabledFeatures(features,old?.enabled,choice.with,choice.without);
  if(!enabled.length)throw new Error('No tune feature would be on. Name one with --with ID, or run tune uninstall claude. Nothing was written.');
  const hooks=resolveHooks(features,enabled,root,await nodeCommand()), path=join(claudeHome(home),'settings.json');
  if(old&&old.path!==path)throw new Error(`Tune is installed in ${old.path}, but this shell resolves ${path}. Run tune uninstall claude with the first settings folder, then install here. Nothing was written.`);
  const current=await safeRead(path), settings=parse(current.text,path);
  // A hooks value of the wrong shape would be lost by the merge below, so refuse it.
  if(settings.hooks!==undefined&&(typeof settings.hooks!=='object'||settings.hooks===null||Array.isArray(settings.hooks))||hooks.some(h=>settings.hooks?.[h.event]!==undefined&&!Array.isArray(settings.hooks[h.event])))
    throw new Error(`${path}: hooks is not an object of arrays. Nothing was written.`);
  const env=wantedEnv(features,enabled), ownedEnv:Record<string,string>={}, warnings:string[]=[];
  // Only a feature that sets env needs env to be an object; pixel-guard alone does not read it.
  if(Object.keys(env).length&&settings.env!==undefined&&!isObject(settings.env))throw new Error(`${path}: env is not an object. Nothing was written.`);
  if(old){stripHooks(settings,old.ownedHooks);stripEnv(settings,old.ownedEnv);}
  for(const [k,v] of Object.entries(env)){
    const have=settings.env?.[k];
    if(have===undefined){settings.env={...settings.env,[k]:v};ownedEnv[k]=v;}
    // A value the user set stays; verify keeps reporting it until the user removes it or the feature is turned off.
    else if(have!==v)warnings.push(`${k} is already ${JSON.stringify(have)} in ${path}; left as is. Remove it and reinstall to use ${v}.`);
  }
  const ownedHooks:ClaudeHook[]=[];
  for(const h of hooks)if(!hasHook(settings,h)){
    settings.hooks={...settings.hooks,[h.event]:[...groups(settings,h.event),{matcher:h.matcher,hooks:[{type:'command',command:h.command}]}]};
    ownedHooks.push(h);
  }
  const text=JSON.stringify(settings,null,2)+'\n', id=new Date().toISOString().replace(/[:.]/g,'-');
  // The first install keeps the original file as its backup, so uninstall can return to the state before any tune feature.
  // After the user edits the file between installs, that backup is stale: uninstall then removes only the owned entries.
  const backup=old?.backup??join('.state','backups','tune-claude',id,'settings.json');
  if(!old)await atomic(join(root,backup),current.text);
  const restorable=old?old.restorable!==false&&hash(current.text)===old.hash:true;
  const receipt:TuneReceipt={platform:'claude',path,enabled,sourceHash:sourceHash(features,enabled),hooks,ownedHooks,env,ownedEnv,hash:hash(text),backup,existed:old?.existed??current.existed,restorable,installedAt:id,verification:'settings written; fresh-session behavior not yet verified'};
  await mkdir(dirname(path),{recursive:true});
  await atomic(path,text);
  try{await saveJSON(receiptPath(root),receipt);}
  catch(e){if(current.existed)await atomic(path,current.text);else await unlink(path);throw e;}
  return warnings.length?{...receipt,warnings}:receipt;
}
export async function tuneVerify(root:string,platform:string,features=FEATURES) {
  supported(platform);
  const r=await previous(root);
  if(!r)return {platform,installed:false,enabled:[],configurationVerified:false,behaviorVerified:false,missingHooks:[],wrongEnv:[],note:'Not installed. Run: harness tune install claude --with ID'};
  let settings:Settings={};try{settings=parse((await safeRead(r.path)).text,r.path);}catch{}
  // Hook commands hold the node path found at install, so verify checks the hooks the receipt recorded.
  const missingHooks=r.hooks.filter(h=>!hasHook(settings,h)), sourceChanged=sourceHash(features,r.enabled)!==r.sourceHash;
  const wrongEnv=Object.entries(r.env??{}).filter(([k,v])=>settings.env?.[k]!==v).map(([k,v])=>({key:k,want:v,have:settings.env?.[k]??null}));
  return {platform,installed:true,path:r.path,enabled:r.enabled,missingHooks,wrongEnv,sourceChanged,configurationVerified:!missingHooks.length&&!wrongEnv.length&&!sourceChanged,behaviorVerified:false,note:sourceChanged?'A tune feature changed since install. Run: harness tune install claude':r.verification};
}
export async function tuneUninstall(root:string,platform:string) {
  supported(platform);
  const r=await previous(root);
  if(!r)throw new Error('Tune features are not installed for claude. Nothing was changed.');
  const now=await safeRead(r.path), untouched=now.existed&&hash(now.text)===r.hash&&r.restorable!==false;
  // Untouched since install: restore the original bytes. Changed since: remove only the owned entries and keep the rest.
  // A file the user deleted stays deleted.
  if(untouched){const original=await readFile(await backupFile(root,r.backup),'utf8');if(r.existed)await atomic(r.path,original);else await unlink(r.path);}
  else if(now.existed)await atomic(r.path,JSON.stringify(stripEnv(stripHooks(parse(now.text,r.path),r.ownedHooks),r.ownedEnv),null,2)+'\n');
  await unlink(receiptPath(root));
  return {removed:true,platform,path:r.path,restoredOriginalBytes:untouched};
}
