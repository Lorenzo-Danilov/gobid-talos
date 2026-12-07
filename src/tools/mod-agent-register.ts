import {isDeepStrictEqual} from 'node:util';
import type {Tool} from '../core/types.js';
import {hookToolContext} from '../hooks/tool-context.js';
import {modAgentLifetime,normalizeModAgent,registerModAgent} from '../plugins/mod-agent-types.js';
export const modAgentRegister:Tool={name:'agent_register',description:'Definisce un tipo di agente della mod nella conversazione corrente, con consenso e revoca allo scaricamento.',execution:'serial',
 schema:{type:'object',properties:{spec:{type:'object'}},required:['spec']},handler:async(input,ctx)=>{
 const registry=ctx.tools?.middleware,owner=registry?.currentOrigin();if(!registry||!ctx.sessionId||!owner||owner.plugin==='engine')throw new Error('agent.register richiede una mod e una conversazione');
 const lifetime=modAgentLifetime(registry,owner.plugin),signal=AbortSignal.any([ctx.signal,lifetime]);
 const spec=structuredClone(input.spec) as Record<string,unknown>,type=normalizeModAgent(spec,owner.plugin),sessionId=ctx.sessionId;
 const check=()=>{signal.throwIfAborted();hookToolContext.getStore()?.revalidatePermissionCall?.();if(modAgentLifetime(registry,owner.plugin)!==lifetime||ctx.extensionContextFactory&&ctx.extensionContextFactory(signal).sessionId!==sessionId)throw new Error('Conversazione o plugin agente cambiato');};
 check();if(!await ctx.confirm('agent_register',`Plugin ${owner.plugin} · ${type.name}\n${JSON.stringify(spec)}`,signal))return JSON.stringify({deny:'Registrazione agente non autorizzata'});
 check();if(!isDeepStrictEqual(type,normalizeModAgent(spec,owner.plugin)))throw new Error('Definizione agente cambiata');
 registerModAgent(registry,sessionId,owner.plugin,type,lifetime);return JSON.stringify({agent:type.name});
 }};
