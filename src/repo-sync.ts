import {access,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {readRepoInventory} from './audit.ts';
import {repoInstall} from './repo.ts';

// After publish, activate or rollback, bring every repo that already carries the harness to the active release.
// Only repos the inventory marks for install and that already hold a manifest are touched: a sync never adds the harness to a new repo.
// Each repo keeps its mode (full or pointer). Files are written, not committed. A failing repo is reported and the others still update.
export type RepoSynced={path:string;version?:string;mode?:'full'|'pointer';skipped?:string;error?:string};
export const INVENTORY='.state/repos.json';

export async function syncRepos(root:string,file=join(root,INVENTORY)):Promise<RepoSynced[]> {
  try {await access(file);} catch(e) {if((e as NodeJS.ErrnoException).code==='ENOENT')return [];return [{path:file,error:(e as Error).message}];}
  let inventory:Awaited<ReturnType<typeof readRepoInventory>>;
  try {inventory=await readRepoInventory(file);} catch(e) {return [{path:file,error:(e as Error).message}];}
  const results:RepoSynced[]=[];
  for(const r of inventory) {
    if(!r.install)continue;
    let mode:'full'|'pointer';
    try {mode=JSON.parse(await readFile(join(r.path,'.agentic-harness/manifest.json'),'utf8')).mode==='pointer'?'pointer':'full';}
    catch(e) {if((e as NodeJS.ErrnoException).code==='ENOENT'){results.push({path:r.path,skipped:'No harness install yet. Run repo install once to opt this repo in.'});continue;}results.push({path:r.path,error:(e as Error).message});continue;}
    try {const x=await repoInstall(root,r.path,{pointer:mode==='pointer'});results.push({path:r.path,version:x.release.version,mode});}
    catch(e) {results.push({path:r.path,error:(e as Error).message});}
  }
  return results;
}
