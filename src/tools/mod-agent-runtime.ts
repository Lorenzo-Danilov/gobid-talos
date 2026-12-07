import {isDeepStrictEqual} from 'node:util';
import type {Tool} from '../core/types.js';
import type {ProviderRegistry} from '../providers/registry.js';
import {auxiliaryModel} from '../core/mod-model-selection.js';
import {loadAgentTypes,findAgentType} from '../core/agent-types.js';
import {sessionAgentTypes} from '../plugins/mod-agent-types.js';
import {teamsForSession} from '../gobidgroup/team-session.js';
import {invokeToolCall} from '../core/tool-executor.js';
import {randomUUID} from 'node:crypto';
export const modAgentList:Tool={name:'mod_agent_list',description:'Elenca soltanto i subagenti della conversazione chiamante.',execution:'parallel',schema:{type:'object',properties:{}},handler:async(_input,ctx)=>{
 if(!ctx.sessionId)throw new Error('Elenco agenti senza sessione');
 return JSON.stringify(teamsForSession(ctx.sessionId).flatMap(team=>team.members.map(member=>({id:member.slug,name:member.slug,type:member.role,status:member.status??'queued',description:member.description??member.mandate,...(member.parentId?{parentId:member.parentId}:{}),...(member.spawnedBy?{spawnedBy:member.spawnedBy}:{})}))));
}};
export function modAgentSpawn(providers:()=>ProviderRegistry,currentModel:()=>string):Tool{return{name:'mod_agent_spawn',description:'Avvia un agente della mod usando consenso, policy e runtime Agent nativi.',execution:'serial',schema:{type:'object',properties:{prompt:{type:'string'},description:{type:'string'},subagentType:{type:'string'},model:{type:'string'},name:{type:'string'},cwd:{type:'string'}},required:['prompt']},handler:async(input,ctx)=>{
 if(typeof input.prompt!=='string'||!input.prompt.trim()||input.prompt.length>200000||Object.keys(input).some(key=>!['prompt','description','subagentType','model','name','cwd'].includes(key)))throw new Error('Richiesta agent.spawn non valida');
 for(const key of ['description','subagentType','model','name','cwd'])if(input[key]!==undefined&&(typeof input[key]!=='string'||!String(input[key]).trim()||String(input[key]).includes('\0')))throw new Error('Campo agent.spawn non valido: '+key);
 const type=findAgentType(sessionAgentTypes(ctx,loadAgentTypes(ctx.cwd,ctx.env)),input.subagentType as string|undefined);if(!type)return JSON.stringify({deny:'Tipo di agente sconosciuto'});
 const parent=ctx.modelContext?.model??currentModel(),requested=type.fork?parent:String(input.model??type.model??parent);
 const selected=requested==='inherit'?parent:auxiliaryModel(providers(),parent,requested);
 const provider=providers().resolve(selected)?.provider;if(!provider)return JSON.stringify({deny:'Modello agente non disponibile: '+selected});
 const result=await invokeToolCall({type:'tool_call',id:'mod-agent-'+randomUUID(),name:'agent',input:{prompt:input.prompt,description:input.description??String(input.prompt).split('\n')[0]!.slice(0,100),subagent_type:type.name,model:selected,...(input.name?{name:input.name}:{}),...(input.cwd!==undefined?{cwd:input.cwd}:{}),background:true,structured:true,wait_for_start:true}},{...ctx,guardToolCall:call=>{
  ctx.guardNestedToolCall?.(call);ctx.signal.throwIfAborted();
  if(providers().resolve(selected)?.provider!==provider)throw new Error('Provider agente cambiato durante il consenso');
  if(!isDeepStrictEqual(findAgentType(sessionAgentTypes(ctx,loadAgentTypes(ctx.cwd,ctx.env)),type.name),type))throw new Error('Definizione agente cambiata durante il consenso');
 },confirm:async(action,detail,signal,origin)=>{
  const consent=await ctx.confirm(action,detail,signal,origin);ctx.signal.throwIfAborted();
  if(providers().resolve(selected)?.provider!==provider)throw new Error('Provider agente cambiato durante il consenso');return consent;
 }});
 if(result.isError||!result.structuredContent)return JSON.stringify({deny:result.output});
 if(result._meta?.talosSyntheticResult===true)return JSON.stringify(result.structuredContent);
 const agentId=result.structuredContent.agentId;if(typeof agentId!=='string'||!agentId)throw new Error('Identità agente nativo mancante');
 return JSON.stringify({model:result.structuredContent.model,agentId});
}};}
