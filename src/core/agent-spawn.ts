import {isDeepStrictEqual} from 'node:util';
import type {MiddlewareData,MiddlewareNext} from '../extensions/middleware.js';
import type {ToolCallPart,ToolContext,ToolResultPart} from './types.js';
import {findAgentType,loadAgentTypes} from './agent-types.js';
import {sessionAgentTypes,agentProvider} from '../plugins/mod-agent-types.js';
import {toolRuleDecision} from './connector-policy.js';
import {redactToolResult} from './secrets.js';
const pins=['tool_use_id','name','fork','parentModel','permissionMode','parentAgentId','provider'];
export function agentSpawnContinuation(input:MiddlewareData,next:MiddlewareNext):MiddlewareNext{
 return Object.assign((value:MiddlewareData)=>{
  for(const key of pins)if(value[key]!==undefined&&!isDeepStrictEqual(value[key],input[key]))throw new Error('Identità agent.spawn immutabile: '+key);
  const final={...value,...Object.fromEntries(pins.filter(key=>Object.hasOwn(input,key)).map(key=>[key,input[key]]))};
  for(const key of pins)if(!Object.hasOwn(input,key)&&final[key]===undefined)delete final[key];
  return next(final);
 },next);
}
export function validateAgentSpawnResult(value:unknown):void{
 const data=value as MiddlewareData|undefined;
 if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('Risultato agent.spawn non valido');
 if(typeof data.deny==='string'&&data.deny.length<=16000&&data.model===undefined&&data.agentId===undefined)return;
 if(data.deny!==undefined)throw new Error('Risultato agent.spawn non valido');
 if(typeof data.model!=='string'||!data.model.trim()||data.model.length>512||data.agentId!==undefined&&(typeof data.agentId!=='string'||!data.agentId))throw new Error('Risultato agent.spawn non valido');
}
export async function runAgentSpawn(call:ToolCallPart,ctx:ToolContext,guards:readonly((call:ToolCallPart)=>void)[],core:(call:ToolCallPart,signal:AbortSignal)=>Promise<ToolResultPart>):Promise<ToolResultPart>{
 const registry=ctx.tools?.middleware;let committed:ToolResultPart|undefined;
 const failure=(message:string):ToolResultPart=>redactToolResult(ctx,{type:'tool_result',callId:call.id,output:message,isError:true});
 try{
  ctx.signal.throwIfAborted();if(!registry||!ctx.tools?.get('agent'))throw new Error('Runtime Agent non disponibile');
  for(const guard of guards)guard(call);if(toolRuleDecision(ctx,call)==='deny')throw new Error('Azione negata da una regola dei permessi');
  const nativeType=findAgentType(sessionAgentTypes(ctx,loadAgentTypes(ctx.cwd,ctx.env)),typeof call.input.subagent_type==='string'?call.input.subagent_type:undefined);
  if(!nativeType)throw new Error('Tipo di agente sconosciuto');
  if(typeof call.input.prompt!=='string'||!call.input.prompt.trim()||typeof call.input.description!=='string'||!call.input.description.trim())throw new Error('Agent richiede prompt e descrizione');
  const permissionMode=ctx.readSettings?.({}).permMode;
  const input:MiddlewareData={tool_use_id:call.id,prompt:call.input.prompt,description:call.input.description,subagentType:nativeType.name,provider:agentProvider(nativeType),
   parentModel:ctx.modelContext?.model??'',...(typeof permissionMode==='string'?{permissionMode}:{}),...(call.input.cwd!==undefined?{cwd:call.input.cwd}:{}),background:nativeType.background===true||call.input.background!==false,fork:nativeType.fork===true,
   ...(call.input.model!==undefined?{model:call.input.model}:{}),...(call.input.name!==undefined?{name:call.input.name}:{}),...(ctx.kingdom?.self?{parentAgentId:ctx.kingdom.self}:{})};
  if(!input.parentModel)throw new Error('Contesto modello richiesto per agent.spawn');
  const origin=registry.currentOrigin();
  const answer=await registry.dispatch('agent.spawn',input,async(final,signal)=>{
   for(const key of pins)if(!isDeepStrictEqual(final[key],input[key]))throw new Error('Identità agent.spawn immutabile: '+key);
   if(typeof final.prompt!=='string'||!final.prompt.trim()||final.prompt.length>200000||typeof final.description!=='string'||!final.description.trim()||final.description.length>2000||typeof final.subagentType!=='string'||typeof final.background!=='boolean')throw new Error('Input agent.spawn non valido');
   if(final.model!==undefined&&(typeof final.model!=='string'||!final.model.trim()||final.model.length>512))throw new Error('Modello agent.spawn non valido');
   if(final.cwd!==undefined&&(typeof final.cwd!=='string'||!final.cwd.trim()||final.cwd.includes('\0')))throw new Error('Directory agent.spawn non valida');
   const type=findAgentType(sessionAgentTypes(ctx,loadAgentTypes(ctx.cwd,ctx.env)),final.subagentType);
   if(!type||input.fork&&type.name!==nativeType.name||!input.fork&&type.fork)throw new Error('Tipo agente o identità fork non validi');
   const updated={...call,input:{...call.input,prompt:final.prompt,description:final.description,subagent_type:type.name,background:final.background,cwd:final.cwd,
    model:final.model,structured:true,...(type.background===true||final.background?{wait_for_start:true}:{})}};
   committed=await core(updated,signal);
   if(committed.isError)return {deny:committed.output};
   const data=committed.structuredContent;return {model:typeof data?.model==='string'&&data.model?data.model:final.model??input.parentModel,...(typeof data?.agentId==='string'?{agentId:data.agentId}:{})};
  },{signal:ctx.signal,validateResult:validateAgentSpawnResult,...(origin.tier!=='core'?{reentryPlugin:origin.plugin}:{})}) as MiddlewareData;
  if(committed)return committed;
  if(typeof answer.deny==='string')return failure(answer.deny);
  return {type:'tool_result',callId:call.id,output:JSON.stringify(answer),structuredContent:answer,isError:false,_meta:{talosSyntheticResult:true}};
 }catch(error){
  const note='agent.spawn: '+String(error instanceof Error?error.message:error);
  if(committed)return redactToolResult(ctx,{...committed,output:committed.output+'\n'+note,isError:true,_meta:{...committed._meta,talosPostprocessingError:true}});
  return failure(note);
 }
}
