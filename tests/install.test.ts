import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadSnapshot,digest,publish,render} from '../src/core.ts';
import {install,verifyInstall,uninstall} from '../src/install.ts';

const BEGIN='<!-- BEGIN AGENTIC HARNESS -->',END='<!-- END AGENTIC HARNESS -->';
const OWN='# My section\n\nKeep every byte of this, including trailing spaces.  \n';
async function fixture(){
  const root=await mkdtemp(join(tmpdir(),'harness-test-')),home=await mkdtemp(join(tmpdir(),'harness-home-'));
  await writeFile(join(root,'core.md'),'# Rules\nBuild a tracer bullet and verify it.');
  await writeFile(join(root,'reference.md'),'# Guide\nDo not suppress errors.');
  await writeFile(join(root,'harness.config.json'),JSON.stringify({core:'core.md',documents:[{id:'guide',title:'Engineering',domain:'engineering',path:'reference.md',sourceUrl:null}]}));
  const r=await publish(root,'1.0.0',digest(await loadSnapshot(root)),true);
  return {root,home,r,gemini:join(home,'.gemini','GEMINI.md')};
}

test('a release build writes antigravity/GEMINI.md with the same policy as the other platforms',async()=>{
  const {root,r}=await fixture();
  const text=await readFile(join(root,'releases/1.0.0/antigravity/GEMINI.md'),'utf8');
  assert.equal(text,render(r)['claude/CLAUDE.md']);
  assert.match(text,/^Harness release 1\.0\.0\.\n/);
  assert.match(await readFile(join(root,'releases/1.0.0/antigravity/README.md'),'utf8'),/antigravity release 1\.0\.0/);
});

test('install antigravity adds the managed block and keeps the text outside it byte-identical',async()=>{
  const {root,home,gemini}=await fixture();
  await mkdir(join(home,'.gemini'));await writeFile(gemini,OWN);
  const receipt=await install(root,'antigravity',home);
  assert.equal(receipt.version,'1.0.0');
  const text=await readFile(gemini,'utf8');
  assert.ok(text.startsWith(OWN),'the user section stays first and unchanged');
  const block=text.slice(text.indexOf(BEGIN),text.indexOf(END)+END.length);
  assert.match(block,new RegExp(`^${BEGIN}\\nHarness release 1\\.0\\.0\\.\\n<!-- Agentic harness release 1\\.0\\.0; digest `));
  assert.equal(text.replace(block,''),OWN+'\n\n');
  assert.ok((await verifyInstall(root,'antigravity')).configurationVerified);
});

test('install antigravity works for a release folder that has no antigravity export',async()=>{
  // Releases published before this platform existed have no antigravity/ folder. Install renders from release.json.
  const {root,home,gemini}=await fixture();
  await rm(join(root,'releases/1.0.0/antigravity'),{recursive:true});
  await install(root,'antigravity',home);
  assert.match(await readFile(gemini,'utf8'),/Harness release 1\.0\.0\./);
});

test('reinstall replaces the block in place and uninstall returns the copy from before the last install',async()=>{
  const {root,home,gemini}=await fixture();
  await mkdir(join(home,'.gemini'));await writeFile(gemini,OWN);
  await install(root,'antigravity',home);
  const first=await readFile(gemini,'utf8');
  await install(root,'antigravity',home);
  assert.equal(await readFile(gemini,'utf8'),first);
  // The second install backed up the first installed copy, so uninstall returns that copy.
  await uninstall(root,'antigravity');
  assert.equal(await readFile(gemini,'utf8'),first);
});

test('uninstall after one install restores the original file exactly',async()=>{
  const {root,home,gemini}=await fixture();
  await mkdir(join(home,'.gemini'));await writeFile(gemini,OWN);
  await install(root,'antigravity',home);
  await uninstall(root,'antigravity');
  assert.equal(await readFile(gemini,'utf8'),OWN);
});

test('install antigravity creates GEMINI.md when it is missing and uninstall removes it',async()=>{
  const {root,home,gemini}=await fixture();
  await install(root,'antigravity',home);
  // managed() puts one blank line before a new block, as it does for CLAUDE.md and AGENTS.md.
  assert.match(await readFile(gemini,'utf8'),new RegExp(`^\\n${BEGIN}\\nHarness release 1\\.0\\.0\\.\\n`));
  await uninstall(root,'antigravity');
  await assert.rejects(readFile(gemini,'utf8'),/ENOENT/);
});

test('a user edit outside the block keeps antigravity verified',async()=>{
  const {root,home,gemini}=await fixture();
  await mkdir(join(home,'.gemini'));await writeFile(gemini,OWN);
  await install(root,'antigravity',home);
  await writeFile(gemini,(await readFile(gemini,'utf8'))+'\nA line the user added later.\n');
  assert.ok((await verifyInstall(root,'antigravity')).configurationVerified,'only the managed block is owned');
});

test('Claude installs an 8000 character Bash limit and restores original settings across reinstalls',async()=>{
  const {root,home}=await fixture(),dir=join(home,'.claude'),path=join(dir,'settings.json');
  const original='{"env":{"BASH_MAX_OUTPUT_LENGTH":"20000","KEEP":"yes"},"hooks":{}}\n';
  await mkdir(dir);await writeFile(path,original);
  await install(root,'claude',home);
  assert.deepEqual(JSON.parse(await readFile(path,'utf8')),{env:{BASH_MAX_OUTPUT_LENGTH:'8000',KEEP:'yes'},hooks:{}});
  await install(root,'claude',home);
  await uninstall(root,'claude');
  assert.equal(await readFile(path,'utf8'),original);
});

test('Claude preserves unrelated changes and refuses malformed settings before writing',async()=>{
  const {root,home}=await fixture(),dir=join(home,'.claude'),path=join(dir,'settings.json');
  await mkdir(dir);
  for(const bad of ['{','[]','{"env":null}','{"env":[]}']){
    await writeFile(path,bad);
    await assert.rejects(install(root,'claude',home),/settings.json/);
    await assert.rejects(readFile(join(dir,'CLAUDE.md')),/ENOENT/);
    assert.equal(await readFile(path,'utf8'),bad);
  }
  await writeFile(path,'{}');
  await install(root,'claude',home);
  await writeFile(path,'{"env":{"BASH_MAX_OUTPUT_LENGTH":"8000","KEEP":"yes"}}');
  assert.ok((await verifyInstall(root,'claude')).configurationVerified);
  await install(root,'claude',home);
  await uninstall(root,'claude');
  assert.deepEqual(JSON.parse(await readFile(path,'utf8')),{env:{KEEP:'yes'}});
});
