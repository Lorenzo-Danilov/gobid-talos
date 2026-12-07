import {isDeepStrictEqual} from 'node:util';
import type {AgentType} from '../core/agent-types.js';
import {parseAgentFile,loadAgentTypes} from '../core/agent-types.js';
import type {MiddlewareRegistry,MiddlewareNext} from '../extensions/middleware.js';
import type {ToolContext} from '../core/types.js';
import {hookToolContext} from '../hooks/tool-context.js';
import {invalidateToolDescriptions} from '../extensions/tool-descriptions.js';
type Data=Record<string,unknown>;
interface Entry{readonly type:AgentType;readonly owner:string;readonly lifetime:AbortSignal}
const scopes=new WeakMap<MiddlewareRegistry,Map<string,Map<string,Entry>>>();
const owners=new WeakMap<MiddlewareRegistry,Map<string,AbortSignal>>();
export function bindModAgentOwner(registry:MiddlewareRegistry,owner:string,lifetime:AbortSignal):void{
 let entries=owners.get(registry);if(!entries)owners.set(registry,entries=new Map());entries.set(owner,lifetime);
 lifetime.addEventListener('abort',()=>{
  if(entries!.get(owner)===lifetime)entries!.delete(owner);
  for(const [session,types]of scopes.get(registry)??[]){for(const [name,entry]of types)if(entry.lifetime===lifetime)types.delete(name);if(!types.size)scopes.get(registry)!.delete(session);}
  invalidateToolDescriptions(registry);
 },{once:true});
}
export function modAgentLifetime(registry:MiddlewareRegistry,owner:string):AbortSignal{
 const signal=owners.get(registry)?.get(owner);if(!signal)throw new Error('Plugin agente non attivo');signal.throwIfAborted();return signal;
}
export function normalizeModAgent(spec:Data,owner:string):AgentType{
 const allowed=['name','description','prompt','tools','disallowedTools','model','effort','permissionMode','mcpServers','hooks','maxTurns','skills','initialPrompt','memory','background','omitClaudeMd','isolation'];
 if(!spec||typeof spec!=='object'||Array.isArray(spec)||Object.keys(spec).some(key=>!allowed.includes(key)))throw new Error('Campo agent.register non supportato');
 for(const key of ['name','description','prompt'])if(typeof spec[key]!=='string'||!String(spec[key]).trim()||String(spec[key]).includes('\0'))throw new Error('Campo agente non valido: '+key);
 if(!/^[A-Za-z0-9_-]{1,64}$/.test(String(spec.name))||String(spec.description).length>2000||String(spec.prompt).length>20000)throw new Error('Nome o dimensione agente non validi');
 for(const key of ['tools','disallowedTools'])if(spec[key]!==undefined&&(!Array.isArray(spec[key])||(spec[key] as unknown[]).length>200||(spec[key] as unknown[]).some(v=>typeof v!=='string'||!v.trim()||v.length>200)))throw new Error('Lista strumenti agente non valida');
 if(spec.model!==undefined&&(typeof spec.model!=='string'||!spec.model.trim()||spec.model.length>200))throw new Error('Modello agente non valido');
 if(spec.hooks!==undefined&&(!spec.hooks||typeof spec.hooks!=='object'||Array.isArray(spec.hooks)))throw new Error('Hook agente non validi');
 const {prompt,...fields}=spec;
 const raw='---\n'+Object.entries(fields).filter(([,value])=>value!==undefined).map(([key,value])=>key+': '+JSON.stringify(value)).join('\n')+'\n---\n'+prompt;
 const parsed=parseAgentFile(raw,String(spec.name),'user');if(!parsed)throw new Error('Definizione agente non valida');
 const type={...parsed,systemPrompt:parsed.instructions,instructions:undefined,name:owner+':'+parsed.name,...(spec.tools!==undefined&&!(spec.tools as string[]).includes('*')?{tools:{...parsed.tools,allow:parsed.tools?.allow??[]}}:{})};
 return Object.freeze(structuredClone(type));
}
export function registerModAgent(registry:MiddlewareRegistry,session:string,owner:string,type:AgentType,lifetime:AbortSignal):void{
 lifetime.throwIfAborted();let sessions=scopes.get(registry);if(!sessions)scopes.set(registry,sessions=new Map());
 let types=sessions.get(session);if(!types){if(sessions.size>=256)throw new Error('Troppe conversazioni con agenti mod');sessions.set(session,types=new Map());}
 const key=type.name.toLowerCase(),old=types.get(key);if(old&&old.owner!==owner)throw new Error('Agente di un altro plugin');
 if(!old&&types.size>=256)throw new Error('Troppi agenti mod nella conversazione');
 types.set(key,{type,owner,lifetime});invalidateToolDescriptions(registry);
}
export function sessionAgentTypes(ctx:Pick<ToolContext,'tools'|'sessionId'>,native:readonly AgentType[]):readonly AgentType[]{
 const dynamic=ctx.tools?.middleware&&ctx.sessionId?scopes.get(ctx.tools.middleware)?.get(ctx.sessionId):undefined;
 const byName=new Map(native.map(type=>[type.name.toLowerCase(),type]));for(const [key,entry]of dynamic??[])if(!entry.lifetime.aborted)byName.set(key,entry.type);return [...byName.values()];
}
export function agentProvider(type:AgentType){return type.name.includes(':')?{plugin:type.name.slice(0,type.name.indexOf(':')),tier:'user'}:{plugin:'engine',tier:'core'};}
export async function isAgentOffered(type:AgentType,ctx:Pick<ToolContext,'tools'|'signal'>,fullContext?:ToolContext):Promise<boolean>{
 const registry=ctx.tools?.middleware;if(!registry?.has('agent.offer'))return true;
 const input={agent:type.name,description:type.description,source:type.source==='builtin'?'built-in':type.name.includes(':')?'plugin':type.source==='project'?'projectSettings':'userSettings',provider:agentProvider(type)};
 const run=()=>registry.dispatch('agent.offer',input,async()=>({isOffered:true}),{signal:ctx.signal,validateResult:value=>{if(!value||typeof value!=='object'||typeof(value as Data).isOffered!=='boolean')throw new Error('Risultato agent.offer non valido');}});
 const result=await(fullContext?hookToolContext.run(fullContext,run):run()) as {isOffered:boolean};return result.isOffered;
}
export function agentOfferContinuation(input:Data,next:MiddlewareNext):MiddlewareNext{
 return Object.assign((value:Data)=>{for(const key of ['agent','description','source','provider'])if(value[key]!==undefined&&!isDeepStrictEqual(value[key],input[key]))throw new Error('Identità agent.offer immutabile');return next({...value,...input});},next);
}

export async function agentListing(ctx:Pick<ToolContext,'tools'|'sessionId'|'cwd'|'env'|'signal'>,fullContext?:ToolContext):Promise<string>{
 const offered=[];for(const type of sessionAgentTypes(ctx,loadAgentTypes(ctx.cwd,ctx.env)))if(await isAgentOffered(type,ctx,fullContext))offered.push(type.name+': '+type.description.replace(/[\r\n]/g,' '));
 return offered.length?'Available agent types:\n'+offered.join('\n').slice(0,32000):'No agent types are currently offered to the model.';
}
