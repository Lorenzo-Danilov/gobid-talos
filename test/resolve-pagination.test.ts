import {test} from 'node:test';import assert from 'node:assert/strict';
import {ToolRegistry} from '../src/tools/registry.js';import {resolveTool} from '../src/tools/resolve.js';
import {bootstrap} from '../src/core/bootstrap.js';
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {invokeToolCall} from '../src/core/tool-executor.js';
import {estimateTokens} from '../src/core/token-estimate.js';
import type {ToolContext} from '../src/core/types.js';
function fixture(){
 const tools=new ToolRegistry();tools.register(resolveTool);let effects=0;
 for(let i=0;i<12;i++)tools.register({name:'item_'+i,capabilities:['family.inspect'],description:'A complete operation '+i+' '+('Detail '.repeat(15)),schema:{type:'object',properties:{path:{type:'string'},mode:{type:'string',enum:['read','inspect']}},required:['path']},continuations:i===0?['item_1']:[],handler:async()=>{effects++;return 'done';}});
 const ctx:ToolContext={cwd:process.cwd(),tools,signal:new AbortController().signal,confirm:async()=>true,sessionId:'pages'};
 const run=async(input:Record<string,unknown>)=>{const result=await invokeToolCall({type:'tool_call',id:'page',name:'resolve',input},ctx);return {result,data:JSON.parse(result.output)};};
 return{tools,ctx,run,effects:()=>effects};
}
test('contract pages fit the budget, contain whole schemas and cover a continuation graph once without activation',async()=>{
 const f=fixture(),seen:string[]=[];let offset:number|null=0,revision:string|undefined,pages=0;
 do{
  const {data,result}=await f.run({capabilities:['family.inspect'],offset,revision,schema_budget:600});
  assert.equal(result.isError,false,result.output);assert.ok(estimateTokens(result.output)<=600);assert.equal(data.total,12);assert.ok(data.contracts.length>0);
  for(const contract of data.contracts){assert.deepEqual(contract.inputSchema,f.tools.get(contract.name)!.inputSchema);assert.ok(!seen.includes(contract.name));seen.push(contract.name);}
  if(data.next_offset!==null){assert.equal(data.status,'partial');assert.ok(data.next_offset>offset!);}else assert.equal(data.status,'ready');
  offset=data.next_offset;revision=data.revision;assert.ok(++pages<=12);
 }while(offset!==null);
 assert.equal(seen.length,12);assert.ok(pages>1);assert.equal(f.effects(),0);
});
test('inventory pages shrink to fit the budget and retain an advancing offset',async()=>{
 const f=fixture(),seen:string[]=[];let offset:number|null=0,revision:string|undefined;
 do{const {result,data}=await f.run({namespace:'tools',limit:50,offset,revision,schema_budget:300});assert.equal(result.isError,false,result.output);assert.ok(estimateTokens(result.output)<=300);assert.ok(data.entries.length>0);for(const row of data.entries){assert.ok(!seen.includes(row.name));seen.push(row.name);}if(data.next_offset!==null)assert.ok(data.next_offset>offset!);offset=data.next_offset;revision=data.revision;}while(offset!==null);
 assert.equal(seen.length,12);assert.equal(f.effects(),0);
});
test('one oversized schema returns an actionable retry without skipping it or marking routine exploration as failed',async()=>{
 const f=fixture();const first=await f.run({names:['item_0'],schema_budget:100});assert.equal(first.data.status,'budget_exceeded');assert.equal(first.result.isError,false);assert.equal(first.data.retry.offset,0);assert.ok(first.data.retry.schema_budget>100);
 const retry=await f.run({names:['item_0'],...first.data.retry});assert.ok(retry.data.contracts.length>0);assert.equal(retry.data.contracts[0].name,'item_0');assert.ok(estimateTokens(retry.result.output)<=first.data.retry.schema_budget);
});
test('explicit limits paginate contracts and a changed catalog refuses continuation',async()=>{
 const f=fixture(),first=await f.run({capabilities:['family.inspect'],limit:1});assert.equal(first.data.contracts.length,1);assert.equal(first.data.next_offset,1);
 f.tools.register({name:'new_item',description:'Added',schema:{type:'object'},handler:async()=>''});
 const stale=await f.run({capabilities:['family.inspect'],offset:1,revision:first.data.revision});assert.equal(stale.data.status,'stale_contract');assert.equal(stale.result.isError,true);assert.equal(stale.data.contracts,undefined);
});
test('a catalog mutation during description cannot return contracts from two catalog generations',async()=>{
 const f=fixture(),controller=new AbortController();
 f.tools.middleware.register('tool.describe',async(e,next)=>{f.tools.remove('item_1');return next(e);},{plugin:'mutate',signal:controller.signal});
 try{const reply=await f.run({names:['item_0']});assert.equal(reply.data.status,'stale_contract');assert.equal(reply.data.contracts,undefined);}finally{controller.abort();}
});
test('the screenshot request for plugin, skill, MCP and hook capabilities is paginated at 600 tokens',async t=>{
 const cwd=mkdtempSync(join(tmpdir(),'resolve-screenshot-'));
 const harness=await bootstrap({cwd,env:{HOME:cwd,TALOS_CONFIG_DIR:join(cwd,'config'),TALOS_NO_GLOBAL_CONFIG:'1',TALOS_WORKSPACE_SESSIONS:'0',TALOS_DEFAULT_TRUST:'deny',TALOS_MODELS_DEV:'0',TALOS_COMPUTER_USE:'0',TALOS_AUTO_TITLE:'0'}});
 t.after(()=>{harness.dispose();rmSync(cwd,{recursive:true,force:true});});
 const tools=harness.tools,ctx={cwd,tools,signal:new AbortController().signal,confirm:async()=>true};
 const capabilities=['plugins.create','plugins.install','plugins.manage','plugins.list','skills.author','skills.install','mcp.add','mcp.manage','mcp.list','hooks.create','hooks.manage','hooks.list'];
 const result=await invokeToolCall({type:'tool_call',id:'screenshot',name:'resolve',input:{capabilities,schema_budget:600}},ctx);const data=JSON.parse(result.output);
 assert.equal(result.isError,false,result.output);assert.equal(data.status,'partial');assert.ok(data.contracts.length>0);assert.ok(data.next_offset>0);assert.ok(estimateTokens(result.output)<=600);
});

test('model default fields from real resolve failures do not block an initial exact lookup',async()=>{
 const f=fixture();
 for(const revision of ['', 'latest'])for(const namespace of ['', 'family','tools']){
  const {result,data}=await f.run({capabilities:[],names:['item_0'],revision,namespace,offset:0,limit:10,schema_budget:6000});
  assert.equal(result.isError,false,result.output);assert.equal(data.status,'ready');assert.equal(data.contracts[0].name,'item_0');assert.equal(data.revision,f.tools.revision);
 }
 const first=await f.run({capabilities:['family.inspect'],limit:1,revision:'latest',namespace:'family'});
 const page=await f.run({capabilities:['family.inspect'],limit:1,revision:first.data.revision,namespace:'family',offset:first.data.next_offset});assert.equal(page.result.isError,false,page.result.output);assert.equal(page.data.offset,1);
 const stale=await f.run({names:['item_0'],revision:'old-real-revision'});assert.equal(stale.data.status,'stale_contract');
 const placeholder=await f.run({names:['item_0'],revision:'latest',offset:1});assert.equal(placeholder.result.isError,true);assert.equal(placeholder.data.retry.offset,0);
});
