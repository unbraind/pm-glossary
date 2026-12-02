import { testTime } from './support/time.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { npmEnvironment } from '../scripts/environment.ts';

/** Execute a captured command with bounded output and credential-free npm settings. */
function execute(executable:string,args:string[],cwd:string,env:NodeJS.ProcessEnv,input?:string,expected=0):string {
  const result=spawnSync(executable,args,{cwd,env,input,encoding:'utf8',timeout:testTime(300000),maxBuffer:4*1024*1024});
  assert.equal(result.status,expected,`${executable} ${args.slice(0,4).join(' ')}: ${result.stderr.slice(-2000)} ${result.stdout.slice(-2000)}`);return result.stdout || (expected === 0 ? result.stdout : result.stderr);
}

test('one packed artifact works with npm, bun, npx, bunx and native SDK without Git',()=>{
  const root=mkdtempSync(join(tmpdir(),'glossary-packed-'));const env=npmEnvironment(process.env);delete env.NODE_V8_COVERAGE;
  try{
    const packed=JSON.parse(execute('npm',['pack','--ignore-scripts','--json','--pack-destination',root],process.cwd(),env)) as {filename:string;files:{path:string}[]}[];
    const archive=join(root,packed[0].filename);const digest=createHash('sha256').update(readFileSync(archive)).digest('hex');
    const bin=join(root,'bin');mkdirSync(bin);const bun=execFileSync('bash',['-c','command -v bun'],{encoding:'utf8',env}).trim();
    symlinkSync('/bin/sh',join(bin,'sh'));symlinkSync(process.execPath,join(bin,'node'));symlinkSync(bun,join(bin,'bun'));symlinkSync(bun,join(bin,'bunx'));
    const npm=execFileSync('bash',['-c','command -v npm'],{encoding:'utf8',env}).trim();const npx=execFileSync('bash',['-c','command -v npx'],{encoding:'utf8',env}).trim();
    symlinkSync(npm,join(bin,'npm'));symlinkSync(npx,join(bin,'npx'));
    for(const manager of ['npm','bun']){
      const cwd=join(root,manager);mkdirSync(cwd);writeFileSync(join(cwd,'package.json'),JSON.stringify({name:'glossary-consumer',version:'1.0.0',private:true,type:'module'}));
      execute(manager,manager==='npm'?['install','--ignore-scripts','--no-audit','--no-fund',archive,'@unbrained/pm-cli@2026.11.4']:['add','--ignore-scripts',archive,'@unbrained/pm-cli@2026.11.4'],cwd,env);
      const safe={...env,PM_PATH:join(cwd,'.agents/pm'),PM_AUTHOR:'consumer',PATH:bin,GIT_CEILING_DIRECTORIES:root,HOME:join(root,'isolated-home')};mkdirSync(safe.HOME,{recursive:true});
      const runner=manager==='npm'?'npx':'bunx';const prefix=manager==='npm'?['--no-install','pm']:['--bun','--no-install','pm'];
      const run=(args:string[],input?:string,expected=0)=>execute(runner,[...prefix,...args],cwd,safe,input,expected);
      run(['init','packed','--defaults','--agent-guidance','skip','--no-merge-fence']);
      run(['package','install','./node_modules/pm-glossary']);
      run(['glossary','--help']);const contracts=JSON.parse(run(['contracts','--json','--output-budget','unbounded']));assert.ok(contracts);
      for(const [flag,value] of [['--output-budget','1600'],['--output-limit','1'],['--output-cursor','unusable']]){
        const refused=JSON.parse(run(['glossary','create','--id','packed-lexicon','--op','birth','--input','-','--json',flag,value],JSON.stringify({title:'Public terminology',domain_key:'release',scopes:[{scope_key:'root',parent:null}]}),2));assert.match(refused.detail,/not a read surface/);
      }
      const small=JSON.parse(run(['glossary','create','--id','packed-lexicon','--op','birth','--input','-','--json','--budget','1'],JSON.stringify({title:'Public terminology',domain_key:'release',scopes:[{scope_key:'root',parent:null}]}),2));assert.equal(small.refusal.code,'output_budget');
      const birth=JSON.parse(run(['glossary','create','--id','packed-lexicon','--op','birth','--input','-','--json','--budget','1600'],JSON.stringify({title:'Public terminology',domain_key:'release',scopes:[{scope_key:'root',parent:null}]})));
      assert.equal(birth.replayed,false);
      const defined=JSON.parse(run(['glossary','define','packed-lexicon','--revision',birth.revision,'--op','gate','--input','-','--json'],JSON.stringify({sense:{sense_id:'gate',term:'gate',scope_key:'root',language:'en',definition:'Reviewed condition.'}})));
      assert.equal(defined.ok,true);
      const alias=JSON.parse(run(['glossary','alias','packed-lexicon','--revision',defined.revision,'--op','alias-gate','--input','-','--json'],JSON.stringify({alias:{alias_id:'door',term:'door',scope_key:'root',language:'en',sense_id:'gate'}})));assert.equal(alias.ok,true);
      run(['create','Reviewed use site','--id','packed-source','--body','é gate']);
      const source=JSON.parse(run(['get','packed-source','--fields','body,item_hash','--json']));
      const binding={binding_id:'first-use',sense_id:'gate',source:{item_id:'packed-source',item_hash:source.item_hash,field_pointer:'/body',start_byte:3,end_byte:7,span_sha256:createHash('sha256').update('gate').digest('hex')}};
      const bindArgs=['glossary','bind','packed-lexicon','--revision',alias.revision,'--op','bind-gate','--input','-'];
      const bound=JSON.parse(run([...bindArgs,'--json'],JSON.stringify({binding})));assert.equal(bound.data.result.kind,'bind');
      assert.match(run(bindArgs,JSON.stringify({binding})),/replayed: true/);
      const evidence=JSON.parse(run(['glossary','check','packed-lexicon','--binding','first-use','--json']));
      assert.deepEqual(evidence.data.binding_evidence,{binding,status:'current',observed_item_hash:source.item_hash});
      assert.match(run(['glossary','check','packed-lexicon','--binding','first-use']),/status: "?current"?/);
      const checked=JSON.parse(run(['glossary','check','packed-lexicon','--json']));assert.equal(checked.ok,true,JSON.stringify(checked));assert.equal(checked.data.findings.length,0);
      const projection=JSON.parse(run(['glossary','resolve','packed-lexicon','--term','gate','--scope','root','--output-include','data','--json']));assert.equal(projection.data.candidates[0].sense_id,'gate');assert.equal(projection.warnings,undefined);
      const page=JSON.parse(run(['glossary','packet','packed-lexicon','--scope','root','--limit','1','--budget','1600','--json']));assert.ok(page.continuation);
      const budgeted=JSON.parse(run(['glossary','packet','packed-lexicon','--scope','root','--json','--output-budget','1600']));
      assert.equal(budgeted.data.rows.length,2);
      const bounded=JSON.parse(run(['glossary','packet','packed-lexicon','--scope','root','--json','--output-limit','1']));
      assert.equal(bounded.data.rows.length,1);
      const wrongCursor=JSON.parse(run(['glossary','packet','packed-lexicon','--scope','root','--json','--output-cursor',page.continuation],undefined,2));
      assert.match(wrongCursor.detail,/continuation/i);
      const next=JSON.parse(run(['glossary','packet','packed-lexicon','--scope','root','--limit','1','--cursor',page.continuation,'--json']));assert.equal(next.data.rows.length,1);
      assert.equal(JSON.parse(run(['glossary','resolve','packed-lexicon','--term','gate','--scope','root','--budget','1','--json'],undefined,2)).refusal.code,'output_budget');const serialized=run(['glossary','resolve','packed-lexicon','--term','gate','--scope','root','--json']);const resolution=JSON.parse(serialized);assert.ok(Buffer.byteLength(serialized)<=resolution.output_fit.output_bytes);assert.ok(Math.ceil(Buffer.byteLength(serialized)/4)<=resolution.output_fit.token_budget);assert.equal(resolution.data.candidates[0].sense_id,'gate');assert.equal(resolution.data.candidates[0].definition,'Reviewed condition.');assert.equal(resolution.data.usable,true);
      assert.match(run(['glossary','resolve','packed-lexicon','--term','gate','--scope','root']),/resolved/);
      const refused=JSON.parse(run(['glossary','define','packed-lexicon','--revision',birth.revision,'--op','stale','--input','-','--json'],JSON.stringify({sense:{sense_id:'gate',term:'gate',scope_key:'root',language:'en',definition:'Other.'}}),4));assert.equal(refused.refusal.code,'revision_conflict');
      const malformed=JSON.parse(run(['glossary','define','packed-lexicon','--revision',defined.revision,'--op','bad','--input','-','--json'],'\u001b[31m',2));assert.equal(malformed.refusal.code,'invalid_input');
      const bindingRequest={id:'packed-lexicon',op:'bind-gate',revision:alias.revision,binding};
      writeFileSync(join(cwd,'sdk.mjs'),`import assert from 'node:assert/strict';
import {bindUseSite,checkGlossary,createDirectoryHost,resolveTerm,readGlossary} from 'pm-glossary';
const host=createDirectoryHost(process.cwd()+'/.agents/pm','consumer');
const result=await resolveTerm(host,{id:'packed-lexicon',term:'gate',scope_key:'root'});
assert.equal(result.resolution,'resolved');
assert.equal((await readGlossary(host,'packed-lexicon')).state.senses.length,1);
assert.equal((await bindUseSite(host,${JSON.stringify(bindingRequest)})).replayed,true);
assert.deepEqual((await checkGlossary(host,{id:'packed-lexicon',binding_id:'first-use'})).binding_evidence,${JSON.stringify(evidence.data.binding_evidence)});
console.log('SDK OK');\n`);
      assert.match(execute(manager==='npm'?'node':'bun',['sdk.mjs'],cwd,safe),/SDK OK/);

      const pinned=JSON.parse(readFileSync('package.json','utf8')).devDependencies['@unbrained/pm-cli'];
      const hostPin=`@unbrained/pm-cli@${pinned}`;
      execute(manager,manager==='npm'?['install','--ignore-scripts','--no-audit','--no-fund',hostPin]:['add','--ignore-scripts',hostPin],cwd,env);
      const resolveArgs=['glossary','resolve','packed-lexicon','--term','gate','--scope','root','--json'];
      const projected=JSON.parse(run([...resolveArgs,'--output-include','data','--output-budget','1600']));
      assert.equal(projected.data.candidates[0].sense_id,'gate');
      assert.equal(projected.warnings,undefined);
      const inspected=JSON.parse(run(['glossary','check','packed-lexicon','--json','--output-row-contract']));
      assert.deepEqual(inspected.row_contract.row_keys,[]);
      const packetArgs=['glossary','packet','packed-lexicon','--scope','root','--json','--output-limit','1'];
      const first=JSON.parse(run([...packetArgs,'--output-row-contract']));
      assert.deepEqual(first.row_contract.row_keys,['data.rows']);
      assert.deepEqual(first.data.rows.map((row:{term:string})=>row.term),['door']);
      const session={version:1,id:'packed',token_budget:4000,spent_tokens:0,seen_item_ids:[]};
      const sessionRead=JSON.parse(run([...packetArgs,'--output-session',JSON.stringify(session)]));
      assert.equal(sessionRead.read_session.next_state.id,'packed');
      const invalid=JSON.parse(run(['glossary','packet','packed-lexicon','--scope','absent','--json'],undefined,2));
      assert.equal(invalid.refusal.code,'invalid_scope');
      assert.deepEqual(invalid.data.rows,[]);

      writeFileSync(join(cwd,'host-sdk.mjs'),`import assert from 'node:assert/strict';
import {PmClient} from '@unbrained/pm-cli/sdk/core';
const pmRoot=process.env.PM_PATH;
const client=new PmClient({pmRoot,author:'consumer'});
const id='packed-lexicon';
const args=[id];
let {revision}=await client.run('glossary check',{args});
for (let index=0; index<6; index++) {
  const identity='row-'+index;
  const input=JSON.stringify({sense:{sense_id:identity,term:identity,scope_key:'root',language:'en',definition:'Reviewed definition. '.repeat(40)}});
  const defined=await client.run('glossary define',{args,options:{input,revision,op:identity}});
  assert.equal(defined.ok,true,JSON.stringify(defined));
  ({revision}=defined);
}
const packet=await client.run('glossary packet',{args,options:{scope:'root',budget:'unbounded',outputLimit:1,outputRowContract:true}});
assert.deepEqual(packet.row_contract.row_keys,['data.rows']);
assert.deepEqual(packet.data.rows.map(row=>row.term),['door']);
const options={scope:'root',budget:'unbounded',outputBudget:800};
const first=await client.run('glossary packet',{args,options});
const cursor=first.output_budget_truncation.recovery.cursor;
assert.ok(first.data.rows.length>0&&first.data.rows.length<8);
const next=await client.run('glossary packet',{args,options:{...options,outputCursor:cursor}});
assert.ok(next.data.rows.length>0);
const terms=['door','gate','row-0','row-1','row-2','row-3','row-4','row-5'];
assert.deepEqual(first.data.rows.map(row=>row.term),terms.slice(0,first.data.rows.length));
assert.deepEqual(next.data.rows.map(row=>row.term),terms.slice(first.data.rows.length,first.data.rows.length+next.data.rows.length));
const resolution=await client.run('glossary resolve',{args,options:{scope:'root',term:'gate',outputBudget:'unbounded',outputInclude:'data'}});
assert.equal(resolution.data.candidates[0].sense_id,'gate');
assert.equal((await client.run('glossary check',{args,options:{outputBudget:'unbounded'}})).ok,true);
await assert.rejects(client.run('glossary create',{options:{outputBudget:'unbounded'}}),{code:'read_output_surface_unsupported',exitCode:2});
console.log('Host SDK OK');
`);
      assert.match(execute(manager==='npm'?'node':'bun',['host-sdk.mjs'],cwd,safe),/Host SDK OK/);
      const costArgs=['glossary','packet','packed-lexicon','--scope','root','--budget','unbounded','--output-budget','800','--json'];
      const costPage=JSON.parse(run(costArgs));
      const hostCursor=costPage.output_budget_truncation.recovery.cursor;
      assert.ok(costPage.data.rows.length>0&&costPage.data.rows.length<8);
      const costNext=JSON.parse(run([...costArgs,'--output-cursor',hostCursor]));
      const terms=['door','gate','row-0','row-1','row-2','row-3','row-4','row-5'];
      assert.deepEqual(costPage.data.rows.map((row:{term:string})=>row.term),terms.slice(0,costPage.data.rows.length));
      assert.ok(costNext.data.rows.length>0);
      assert.deepEqual(costNext.data.rows.map((row:{term:string})=>row.term),terms.slice(costPage.data.rows.length,costPage.data.rows.length+costNext.data.rows.length));
    }
    assert.equal(createHash('sha256').update(readFileSync(archive)).digest('hex'),digest);
    writeFileSync('packed-receipt.local.json',JSON.stringify({sha256:digest,files:packed[0].files.map(file=>file.path),journeys:2,commands:['npm','bun','npx','bunx'],git_in_path:false},null,2));
  }finally{rmSync(root,{recursive:true,force:true});}
});
