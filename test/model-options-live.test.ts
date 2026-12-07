import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ProviderRegistry} from '../src/providers/registry.js';
import {modelOptions} from '../src/tui/repl.js';
import {parseModelCatalog} from '../src/providers/model-catalog.js';

test('the model picker uses account and API inventories instead of stale built-in or public hints',async()=>{
 for(const id of ['claude-code','anthropic']){
  const registry=new ProviderRegistry();registry.register({id,models:['claude-fable-5-1'],complete:async()=>({text:'',toolCalls:[],stopReason:'end'}),listModels:async()=>[{id:'claude-fable-5-2',label:'Fable 5.2'}]});
  await registry.refreshModels({force:true});
  const rows=modelOptions(registry.list(),new Map([['anthropic',[{id:'claude-fable-5-1'},{id:'not-available-to-account'}]]]));
  assert.deepEqual(rows.map(row=>row.value.modelId),['claude-fable-5-2']);
 }
});
test('provider order wins and metadata enriches but cannot hide an unknown newly released chat model',async()=>{
 const registry=new ProviderRegistry();registry.register({id:'anthropic',models:['old'],complete:async()=>({text:'',toolCalls:[],stopReason:'end'}),listModels:async()=>[
  {id:'new-release',label:'New'},{id:'embedding',label:'Embedding'},{id:'text',label:'Text'}]});await registry.refreshModels();
 const catalog=parseModelCatalog({anthropic:{models:{embedding:{modalities:{output:['embedding']},tool_call:false},text:{modalities:{output:['text']},tool_call:true}}}});
 assert.deepEqual(modelOptions(registry.list(),undefined,catalog).map(row=>row.value.modelId),['new-release','text']);
});
