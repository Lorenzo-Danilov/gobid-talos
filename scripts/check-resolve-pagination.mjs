import assert from 'node:assert/strict';
import {ToolRegistry} from '../dist/tools/registry.js';import {resolveTool} from '../dist/tools/resolve.js';
import {invokeToolCall} from '../dist/core/tool-executor.js';import {estimateTokens} from '../dist/core/compaction.js';
const tools=new ToolRegistry();tools.register(resolveTool);let effects=0;
for(let i=0;i<12;i++)tools.register({name:'operation_'+i,description:'An operation '+('complete schema '.repeat(8)),capabilities:['sample.inspect'],schema:{type:'object',properties:{path:{type:'string'}},required:['path']},handler:async()=>{effects++;return 'done';}});
const ctx={cwd:process.cwd(),tools,signal:new AbortController().signal,confirm:async()=>true};let offset=0,revision;const seen=new Set();
do{
 const result=await invokeToolCall({type:'tool_call',name:'resolve',id:'page',input:{capabilities:['sample.inspect'],offset,revision,schema_budget:600}},ctx);
 assert.equal(result.isError,false,result.output);assert.ok(estimateTokens(result.output)<=600);const page=JSON.parse(result.output);
 for(const contract of page.contracts){assert.ok(!seen.has(contract.name));seen.add(contract.name);assert.equal(contract.inputSchema.required[0],'path');}
 if(page.next_offset!==null)assert.ok(page.next_offset>offset);offset=page.next_offset;revision=page.revision;
}while(offset!==null);
assert.equal(seen.size,12);assert.equal(effects,0);console.log('Native resolve pagination, budget and complete schemas OK');
