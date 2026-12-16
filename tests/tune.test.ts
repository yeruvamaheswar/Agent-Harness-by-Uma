import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,mkdir,access,unlink,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {CODE_ROOT} from '../src/env.ts';
import {FEATURES,tuneInstall,tuneVerify,tuneUninstall,enabledFeatures,resolveHooks} from '../src/tune.ts';
import {pixelDecision,hookOutput,PIXEL_MATCHER,PIXEL_TOOL,REASON} from '../src/pixel-guard.ts';

const run=promisify(execFile);
async function fixture(settings?:string){
 const root=await mkdtemp(join(tmpdir(),'tune-root-')),home=await mkdtemp(join(tmpdir(),'tune-home-'));
 const path=join(home,'.claude','settings.json');
 if(settings!==undefined){await mkdir(join(home,'.claude'),{recursive:true});await writeFile(path,settings);}
 return {root,home,path};
}
const read=async(path:string)=>JSON.parse(await readFile(path,'utf8'));
const exists=(path:string)=>access(path).then(()=>true,()=>false);
const guardCommand=(s:{hooks?:{PreToolUse?:{hooks:{command:string}[]}[]}})=>(s.hooks?.PreToolUse??[]).flatMap(g=>g.hooks.map(h=>h.command)).filter(c=>c.includes('pixel-guard-hook.ts'));

test('pixel guard: the lead may not take or read images; subagents and other tools may',()=>{
 const deny=(input:object)=>pixelDecision(input).deny;
 assert.equal(deny({tool_name:'Read',tool_input:{file_path:'/tmp/shot.PNG'}}),true);
 assert.equal(deny({tool_name:'Read',tool_input:{file_path:'/tmp/a.jpeg'}}),true);
 assert.equal(deny({tool_name:'Read',tool_input:{file_path:'/tmp/notes.md'}}),false);
 assert.equal(deny({tool_name:'Read',tool_input:{}}),false);
 assert.equal(deny({tool_name:'Read',tool_input:{file_path:'/Users/u/.t3/userdata/attachments/x.png'}}),false,'user attachments are part of the request');
 for(const tool of ['mcp__computer-use__app_screenshot','mcp__computer-use__computer_batch','mcp__t3-code__preview_snapshot','mcp__t3-code__device_screenshot','mcp__Claude_Browser__browser_batch','mcp__Claude_Code_iOS_Simulator__control','mcp__claude-in-chrome__take_screenshot'])
  assert.equal(deny({tool_name:tool}),true,tool);
 for(const tool of ['Bash','Edit','mcp__t3-code__html_preview','mcp__t3-code__html_render','mcp__t3-code__preview_open'])
  assert.equal(deny({tool_name:tool}),false,tool);
 assert.equal(deny({tool_name:'mcp__computer-use__app_screenshot',agent_id:'a1'}),false,'a subagent may take screenshots');
 assert.equal(deny({tool_name:'Read',tool_input:{file_path:'/tmp/shot.png'},agent_id:'a1'}),false);
});
test('pixel guard: the settings matcher covers every tool the guard denies, and nothing it allows',()=>{
 const matcher=new RegExp(PIXEL_MATCHER);
 for(const tool of ['Read','mcp__computer-use__app_screenshot','mcp__t3-code__preview_snapshot','mcp__t3-code__device_screenshot','mcp__Claude_Browser__computer','mcp__Claude_Browser__browser_batch','mcp__Claude_Code_iOS_Simulator__control','mcp__x__take_screenshot','mcp__x__Screenshot']){
  assert.ok(matcher.test(tool),tool);
  if(tool!=='Read')assert.ok(PIXEL_TOOL.test(tool),tool);
 }
 for(const tool of ['Bash','ReadMcpResourceTool','mcp__t3-code__html_preview','mcp__t3-code__preview_open'])assert.equal(matcher.test(tool),false,tool);
});
test('pixel guard hook: prints a deny decision for the lead, nothing for a subagent, and survives bad input',async()=>{
 const hook=join(CODE_ROOT,'src','pixel-guard-hook.ts');
 const call=(input:string)=>new Promise<{stdout:string;stderr:string}>((resolve,reject)=>{
  const child=execFile(process.execPath,['--experimental-strip-types',hook],(e,stdout,stderr)=>e?reject(e):resolve({stdout,stderr}));
  child.stdin!.end(input);
 });
 const lead=await call(JSON.stringify({tool_name:'mcp__computer-use__app_screenshot',tool_input:{}}));
 assert.deepEqual(JSON.parse(lead.stdout),{hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:REASON}});
 assert.equal((await call(JSON.stringify({tool_name:'mcp__computer-use__app_screenshot',agent_id:'a1'}))).stdout,'');
 const bad=await call('not json');
 assert.equal(bad.stdout,'');assert.match(bad.stderr,/pixel-guard: ignored unreadable hook input/);
 assert.equal(hookOutput({deny:false}),undefined);
});
test('tune: features are opt-in; --with and --without change the recorded set; unknown IDs are refused',()=>{
 const f=[{id:'a',why:'x',hooks:[]},{id:'b',why:'x',hooks:[]}];
 assert.deepEqual(enabledFeatures(f,[],['b']),['b']);
 assert.deepEqual(enabledFeatures(f,['b'],['a']),['a','b']);
 assert.deepEqual(enabledFeatures(f,['a','b'],[],['a']),['b']);
 assert.deepEqual(enabledFeatures(f,['gone','a']),['a'],'a feature removed from the source drops out');
 assert.throws(()=>enabledFeatures(f,[],['c']),/Unknown tune feature c/);
});
test('tune: hook commands are filled and shell-quoted word by word',()=>{
 const [h]=resolveHooks(FEATURES,['pixel-guard'],'/r',"/opt/no'de",'/code dir');
 assert.equal(h.command,`'/opt/no'\\''de' --experimental-strip-types '/code dir/src/pixel-guard-hook.ts'`);
 assert.deepEqual(resolveHooks(FEATURES,[],'/r','/n'),[]);
});
test('tune install --with pixel-guard adds one hook, keeps other settings and hooks, and verify passes',async()=>{
 const userHook={matcher:'Bash',hooks:[{type:'command',command:'echo mine'}]};
 const {root,home,path}=await fixture(JSON.stringify({model:'opus',permissions:{deny:['Bash(rm -rf:*)']},hooks:{PreToolUse:[userHook]}}));
 await assert.rejects(tuneInstall(root,'claude',{},home),/No tune feature would be on/);
 assert.equal(await exists(join(root,'.state','installations','tune-claude.json')),false);
 const r=await tuneInstall(root,'claude',{with:['pixel-guard']},home);
 assert.deepEqual(r.enabled,['pixel-guard']);
 const s=await read(path);
 assert.equal(s.model,'opus');assert.deepEqual(s.permissions,{deny:['Bash(rm -rf:*)']});
 assert.deepEqual(s.hooks.PreToolUse[0],userHook);
 assert.equal(s.hooks.PreToolUse[1].matcher,PIXEL_MATCHER);
 assert.equal(guardCommand(s).length,1);
 const v=await tuneVerify(root,'claude');
 assert.equal(v.configurationVerified,true);assert.equal(v.behaviorVerified,false);assert.deepEqual(v.enabled,['pixel-guard']);
 // A reinstall with no flags keeps the recorded choice and does not add a second hook.
 await tuneInstall(root,'claude',{},home);
 assert.equal(guardCommand(await read(path)).length,1);
});
test('tune verify reports a removed hook; uninstall of an untouched file restores the original bytes',async()=>{
 const original='{\n  "model": "opus"\n}';
 const {root,home,path}=await fixture(original);
 await tuneInstall(root,'claude',{with:['pixel-guard']},home);
 const s=await read(path);
 await writeFile(path,JSON.stringify({model:'opus'}));
 const v=await tuneVerify(root,'claude');
 assert.equal(v.configurationVerified,false);assert.equal(v.missingHooks.length,1);
 await writeFile(path,JSON.stringify(s,null,2)+'\n');
 const u=await tuneUninstall(root,'claude');
 assert.equal(u.restoredOriginalBytes,true);
 assert.equal(await readFile(path,'utf8'),original);
 assert.equal((await tuneVerify(root,'claude')).installed,false);
});
test('tune uninstall after a user edit removes only the owned hook; --without of the last feature is refused',async()=>{
 const {root,home,path}=await fixture('{}');
 await tuneInstall(root,'claude',{with:['pixel-guard']},home);
 const s=await read(path);s.theme='dark';s.hooks.PreToolUse[0].hooks.push({type:'command',command:'echo mine'});
 await writeFile(path,JSON.stringify(s));
 await assert.rejects(tuneInstall(root,'claude',{without:['pixel-guard']},home),/No tune feature would be on/);
 const u=await tuneUninstall(root,'claude');
 assert.equal(u.restoredOriginalBytes,false);
 const after=await read(path);
 assert.equal(after.theme,'dark');
 assert.deepEqual(after.hooks.PreToolUse,[{matcher:PIXEL_MATCHER,hooks:[{type:'command',command:'echo mine'}]}]);
});
test('tune uninstall removes a settings file the install created; install refuses invalid JSON without writing',async()=>{
 const a=await fixture();
 await tuneInstall(a.root,'claude',{with:['pixel-guard']},a.home);
 assert.equal(await exists(a.path),true);
 await tuneUninstall(a.root,'claude');
 assert.equal(await exists(a.path),false);
 const b=await fixture('[1]');
 await assert.rejects(tuneInstall(b.root,'claude',{with:['pixel-guard']},b.home),/not a JSON object/);
 assert.equal(await readFile(b.path,'utf8'),'[1]');
 await assert.rejects(tuneInstall(b.root,'codex',{with:['pixel-guard']},b.home),/Supported tune platforms: claude/);
});
test('status skips the tune receipt and reports tune (regression)',async()=>{
 const {root,home}=await fixture('{}');
 await writeFile(join(root,'harness.config.json'),JSON.stringify({core:'core.md',documents:[]}));
 await tuneInstall(root,'claude',{with:['pixel-guard']},home);
 const env={...process.env,HOME:home,CLAUDE_CONFIG_DIR:join(home,'claude-config'),HARNESS_ROOT:''};
 const out=await run(process.execPath,['--experimental-strip-types',join(CODE_ROOT,'src/cli.ts'),'--root',root,'status'],{cwd:tmpdir(),env});
 const s=JSON.parse(out.stdout);
 assert.equal(s.installations.length,0);
 assert.equal(s.tune.installed,true);
});
// Review round 1 regressions (Antigravity gemini-4-neon, 2026-12-15).
test('tune uninstall after a user edit between two installs keeps the edit (regression)',async()=>{
 const {root,home,path}=await fixture(JSON.stringify({model:'opus'}));
 await tuneInstall(root,'claude',{with:['pixel-guard']},home);
 const s=await read(path);s.theme='dark';await writeFile(path,JSON.stringify(s));
 const r=await tuneInstall(root,'claude',{},home);
 assert.equal(r.restorable,false);
 const u=await tuneUninstall(root,'claude');
 assert.equal(u.restoredOriginalBytes,false);
 const after=await read(path);
 assert.equal(after.theme,'dark');assert.equal(after.model,'opus');assert.equal(after.hooks,undefined);
});
test('tune uninstall after an edit between installs keeps a file the first install created (regression)',async()=>{
 const {root,home,path}=await fixture();
 await tuneInstall(root,'claude',{with:['pixel-guard']},home);
 const s=await read(path);s.theme='dark';await writeFile(path,JSON.stringify(s));
 await tuneInstall(root,'claude',{},home);
 await tuneUninstall(root,'claude');
 assert.deepEqual(await read(path),{theme:'dark'});
});
test('tune install refuses another settings folder than the receipt names (regression)',async()=>{
 const a=await fixture('{}'),other=await mkdtemp(join(tmpdir(),'tune-home-'));
 await tuneInstall(a.root,'claude',{with:['pixel-guard']},a.home);
 await assert.rejects(tuneInstall(a.root,'claude',{},other),/Tune is installed in .*Nothing was written/);
 assert.equal(await exists(join(other,'.claude','settings.json')),false);
});
test('tune uninstall leaves a deleted settings file deleted (regression)',async()=>{
 const {root,home,path}=await fixture('{}');
 await tuneInstall(root,'claude',{with:['pixel-guard']},home);
 await unlink(path);
 await tuneUninstall(root,'claude');
 assert.equal(await exists(path),false);
});
test('a failed receipt write removes a settings file the install created (regression)',async()=>{
 const {root,home,path}=await fixture();
 const dir=join(root,'.state','installations');
 await mkdir(dir,{recursive:true});await chmod(dir,0o500);
 try{await assert.rejects(tuneInstall(root,'claude',{with:['pixel-guard']},home),/EACCES|permission/i);}
 finally{await chmod(dir,0o700);}
 assert.equal(await exists(path),false);
});
test('uninstall keeps unrelated empty and malformed hook groups (regression)',async()=>{
 const {root,home,path}=await fixture(JSON.stringify({hooks:{PreToolUse:[{matcher:'Bash',hooks:[]},{matcher:PIXEL_MATCHER,hooks:{}}]}}));
 await tuneInstall(root,'claude',{with:['pixel-guard']},home);
 const s=await read(path);s.theme='dark';await writeFile(path,JSON.stringify(s));
 await tuneUninstall(root,'claude');
 assert.deepEqual((await read(path)).hooks,{PreToolUse:[{matcher:'Bash',hooks:[]},{matcher:PIXEL_MATCHER,hooks:{}}]});
});
test('a hook the user already had is not owned and survives uninstall; verify reports a changed feature',async()=>{
 const {root,home,path}=await fixture('{}');
 await tuneInstall(root,'claude',{with:['pixel-guard']},home);
 const mine=await read(path);
 await tuneUninstall(root,'claude');
 await writeFile(path,JSON.stringify(mine));
 const r=await tuneInstall(root,'claude',{with:['pixel-guard']},home);
 assert.deepEqual(r.ownedHooks,[]);
 const changed=FEATURES.map(f=>({...f,why:f.why+' changed'}));
 const v=await tuneVerify(root,'claude',changed);
 assert.equal(v.sourceChanged,true);assert.equal(v.configurationVerified,false);
 const s=await read(path);s.theme='dark';await writeFile(path,JSON.stringify(s));
 await tuneUninstall(root,'claude');
 assert.equal(guardCommand(await read(path)).length,1,'the hook the user had stays');
});
test('tune CLI: list, install, verify exit codes, and refused flag forms',async()=>{
 const {root,home,path}=await fixture('{}');
 const env={...process.env,HOME:home,CLAUDE_CONFIG_DIR:join(home,'.claude'),HARNESS_ROOT:''};
 const cli=(...a:string[])=>run(process.execPath,['--experimental-strip-types',join(CODE_ROOT,'src/cli.ts'),'--root',root,'tune',...a],{cwd:tmpdir(),env}).then(r=>({code:0,...r}),(e:{code:number;stdout:string;stderr:string})=>e);
 assert.deepEqual(JSON.parse((await cli('list')).stdout).map((f:{id:string})=>f.id),FEATURES.map(f=>f.id));
 assert.equal((await cli('install','claude','--with','pixel-guard')).code,0);
 assert.equal((await cli('verify','claude')).code,0);
 await writeFile(path,'{}');
 assert.equal((await cli('verify','claude')).code,1);
 const missing=await cli('install','claude','--with');
 assert.equal(missing.code,1);assert.match(missing.stderr,/Missing IDs after --with/);
 const twice=await cli('install','claude','--with','pixel-guard','--with','pixel-guard');
 assert.equal(twice.code,1);assert.match(twice.stderr,/Give --with once/);
});
// Review round 2 regressions (Antigravity gemini-4-neon, 2026-12-15).
test('install refuses a hooks value of the wrong shape without writing (regression)',async()=>{
 for(const bad of [{hooks:'abc'},{hooks:[1,2]},{hooks:{PreToolUse:{matcher:'Bash',hooks:[]}}}]){
  const {root,home,path}=await fixture(JSON.stringify(bad));
  await assert.rejects(tuneInstall(root,'claude',{with:['pixel-guard']},home),/hooks is not an object of arrays/);
  assert.equal(await readFile(path,'utf8'),JSON.stringify(bad));
 }
});
test('the CLI refuses --with with only commas; the deny reason does not tell the agent to turn the guard off (regression)',async()=>{
 const {root,home}=await fixture('{}');
 const env={...process.env,HOME:home,CLAUDE_CONFIG_DIR:join(home,'.claude'),HARNESS_ROOT:''};
 const r=await run(process.execPath,['--experimental-strip-types',join(CODE_ROOT,'src/cli.ts'),'--root',root,'tune','install','claude','--with',','],{cwd:tmpdir(),env}).then(()=>({code:0,stderr:''}),(e:{code:number;stderr:string})=>e);
 assert.equal(r.code,1);assert.match(r.stderr,/Missing IDs after --with/);
 assert.match(REASON,/only the user does that/);assert.doesNotMatch(REASON,/--without/);
});
test('bash-offload sets BASH_MAX_OUTPUT_LENGTH to 8000, keeps other env, and uninstall removes only that value',async()=>{
 const {root,home,path}=await fixture(JSON.stringify({env:{FOO:'1'}}));
 const r=await tuneInstall(root,'claude',{with:['bash-offload']},home);
 assert.deepEqual(r.ownedEnv,{BASH_MAX_OUTPUT_LENGTH:'8000'});assert.equal('warnings' in r,false);
 assert.deepEqual((await read(path)).env,{FOO:'1',BASH_MAX_OUTPUT_LENGTH:'8000'});
 assert.equal((await tuneVerify(root,'claude')).configurationVerified,true);
 const s=await read(path);s.env.FOO='2';await writeFile(path,JSON.stringify(s));
 await tuneUninstall(root,'claude');
 assert.deepEqual((await read(path)).env,{FOO:'2'});
});
test('bash-offload leaves a value the user set, warns, and verify reports it',async()=>{
 const {root,home,path}=await fixture(JSON.stringify({env:{BASH_MAX_OUTPUT_LENGTH:'20000'}}));
 const r=await tuneInstall(root,'claude',{with:['bash-offload']},home);
 assert.deepEqual(r.ownedEnv,{});
 assert.match(('warnings' in r?r.warnings:[]).join(),/already "20000"/);
 assert.equal((await read(path)).env.BASH_MAX_OUTPUT_LENGTH,'20000');
 const v=await tuneVerify(root,'claude');
 assert.equal(v.configurationVerified,false);assert.deepEqual(v.wrongEnv,[{key:'BASH_MAX_OUTPUT_LENGTH',want:'8000',have:'20000'}]);
 const s=await read(path);s.model='x';await writeFile(path,JSON.stringify(s));
 await tuneUninstall(root,'claude');
 assert.equal((await read(path)).env.BASH_MAX_OUTPUT_LENGTH,'20000','a value the user set survives uninstall');
});
test('bash-offload: --without drops the owned value on reinstall; both features install together; a non-object env is refused',async()=>{
 const {root,home,path}=await fixture('{}');
 await tuneInstall(root,'claude',{with:['pixel-guard','bash-offload']},home);
 let s=await read(path);
 assert.equal(s.env.BASH_MAX_OUTPUT_LENGTH,'8000');assert.equal(guardCommand(s).length,1);
 await tuneInstall(root,'claude',{without:['bash-offload']},home);
 s=await read(path);
 assert.equal(s.env,undefined);assert.equal(guardCommand(s).length,1);
 assert.equal((await tuneVerify(root,'claude')).configurationVerified,true);
 const b=await fixture(JSON.stringify({env:'x'}));
 await assert.rejects(tuneInstall(b.root,'claude',{with:['bash-offload']},b.home),/env is not an object/);
 assert.equal(await readFile(b.path,'utf8'),JSON.stringify({env:'x'}));
});
// bash-offload review round 1 regressions (Antigravity gemini-4-neon, 2026-12-15).
test('bash-offload: an empty or non-object env the user left stays; pixel-guard alone ignores env (regression)',async()=>{
 for(const env of [{},[],null,'x']){
  const {root,home,path}=await fixture(JSON.stringify({env}));
  await tuneInstall(root,'claude',{with:['pixel-guard']},home);
  await tuneInstall(root,'claude',{},home);
  assert.deepEqual((await read(path)).env,env,JSON.stringify(env));
  const s=await read(path);s.theme='dark';await writeFile(path,JSON.stringify(s));
  await tuneUninstall(root,'claude');
  assert.deepEqual((await read(path)).env,env,JSON.stringify(env));
 }
 for(const env of [[],null]){
  const {root,home,path}=await fixture(JSON.stringify({env}));
  await assert.rejects(tuneInstall(root,'claude',{with:['bash-offload']},home),/env is not an object/);
  assert.equal(await readFile(path,'utf8'),JSON.stringify({env}));
 }
});
test('bash-offload: the same value already set is not owned and stays; a value the user changed after install stays (regression)',async()=>{
 const a=await fixture(JSON.stringify({env:{BASH_MAX_OUTPUT_LENGTH:'8000'}}));
 const r=await tuneInstall(a.root,'claude',{with:['bash-offload']},a.home);
 assert.deepEqual(r.ownedEnv,{});assert.equal('warnings' in r,false);
 const s=await read(a.path);s.theme='dark';await writeFile(a.path,JSON.stringify(s));
 await tuneUninstall(a.root,'claude');
 assert.equal((await read(a.path)).env.BASH_MAX_OUTPUT_LENGTH,'8000');
 const b=await fixture('{}');
 await tuneInstall(b.root,'claude',{with:['bash-offload','pixel-guard']},b.home);
 const t=await read(b.path);t.env.BASH_MAX_OUTPUT_LENGTH='20000';await writeFile(b.path,JSON.stringify(t));
 await tuneInstall(b.root,'claude',{},b.home);
 assert.equal((await read(b.path)).env.BASH_MAX_OUTPUT_LENGTH,'20000');
 await tuneUninstall(b.root,'claude');
 assert.equal((await read(b.path)).env.BASH_MAX_OUTPUT_LENGTH,'20000');
});
test('bash-offload: a receipt from before env support verifies, reinstalls and uninstalls (regression)',async()=>{
 const {root,home,path}=await fixture('{}');
 await tuneInstall(root,'claude',{with:['pixel-guard']},home);
 const file=join(root,'.state','installations','tune-claude.json'),receipt=await read(file);
 delete receipt.env;delete receipt.ownedEnv;await writeFile(file,JSON.stringify(receipt));
 assert.equal((await tuneVerify(root,'claude')).configurationVerified,true);
 await tuneInstall(root,'claude',{with:['bash-offload']},home);
 assert.equal((await read(path)).env.BASH_MAX_OUTPUT_LENGTH,'8000');
 await tuneUninstall(root,'claude');
 assert.equal(await readFile(path,'utf8'),'{}');
});
