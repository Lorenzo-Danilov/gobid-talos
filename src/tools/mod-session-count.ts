import type {Tool,ToolContext,ToolDef,TokenCountRequest} from '../core/types.js';
import type {ProviderRegistry} from '../providers/registry.js';
import {modContextSummary} from '../plugins/mod-context-summary.js';
import {contextWindowFor} from '../core/compaction.js';
import {hookToolContext} from '../hooks/tool-context.js';
import {isDeepStrictEqual} from 'node:util';

export function modSessionCount(providers:()=>ProviderRegistry,currentModel:()=>string):Tool{
 return{name:'session_count',execution:'serial',_meta:{ui:{visibility:['app']}},description:'Conta il contesto corrente con l’API token del provider, con consenso e riepilogo per file e tool.',
 schema:{type:'object',properties:{columns:{type:'integer',minimum:1,maximum:1000}},additionalProperties:false},
 async handler(input,ctx){
  if(Object.keys(input).some(key=>key!=='columns')||input.columns!==undefined&&(!Number.isInteger(input.columns)||Number(input.columns)<1||Number(input.columns)>1000))throw new Error('Opzioni session.usage full non valide');
  const initial=ctx.modelContext;if(!initial||!ctx.sessionId)throw new Error('Contesto della sessione non disponibile');
  const resolved=providers().resolve(initial.model??currentModel());if(!resolved?.provider.countTokens)throw new Error('Il provider corrente non offre un’API nativa di conteggio token; usare breakdown summary');
  const provider=resolved.provider,count=provider.countTokens!.bind(provider);
  const loaded=ctx.tools?.defs?.()??[],deferred=ctx.tools?.catalog()??[],files=initial.sources?.memoryFiles??[],agents=initial.sources?.agents??[];
  const snapshot=structuredClone({context:initial,loaded,deferred});
  const allTools=[...loaded,...deferred],requests=4+allTools.length+files.length+agents.length;
  if(requests>512)throw new Error('Conteggio completo oltre il limite di 512 richieste; usare summary');
  const check=()=>{
   ctx.signal.throwIfAborted();hookToolContext.getStore()?.revalidatePermissionCall?.();
   const call={type:'tool_call' as const,id:'session-count',name:'session_count',input};
   (ctx.guardNestedToolCall??ctx.guardToolCall)?.(call);if(ctx.permissionDecision?.(call)==='deny')throw new Error('Conteggio token negato dalle regole correnti');
   if(providers().resolve(initial.model??currentModel())?.provider!==provider||!isDeepStrictEqual(snapshot,{context:ctx.modelContext,loaded:ctx.tools?.defs?.()??[],deferred:ctx.tools?.catalog()??[]}))throw new Error('Modello, contesto o catalogo cambiati durante il conteggio');
  };
  check();if(!await ctx.confirm('session_count',`${ctx.sessionId}\n${initial.model}\n${requests} richieste di conteggio token al provider; nessuna generazione${provider.tokenCountFormat?"\nFormato conteggiato: "+provider.tokenCountFormat+" (proiezione del contesto, non fatturazione Chat Completions)":""}`,ctx.signal))throw new Error('Conteggio token non autorizzato');check();
  const signal=AbortSignal.any([ctx.signal,AbortSignal.timeout(120000)]);
  const run=async(system:string,tools:readonly ToolDef[],messages:TokenCountRequest['messages'],full=false)=>{
   check();signal.throwIfAborted();const tokens=await count({model:resolved.modelId,system,...(full&&initial.turnContext?{turnContext:initial.turnContext}:{}),tools,messages:messages.length?messages:[{role:'user',content:[{type:'text',text:'.'}]}],signal});check();
   if(!Number.isSafeInteger(tokens)||tokens<0)throw new Error('Conteggio token provider non valido');return tokens;
  };
  const baseline=await run('',[],[]),system= Math.max(0,await run(initial.system,[],[])-baseline),tools=Math.max(0,await run('',loaded,[])-baseline);
  const total=await run(initial.system,loaded,initial.messages.map(message=>message.modelContent?{...message,content:message.modelContent}:message),true);
  const summary=modContextSummary(ctx,contextWindowFor(initial.model,initial.window),Number(input.columns??80),undefined,{system,tools,messages:Math.max(0,total-system-tools),total});
  const costs=new Map<string,number>();
  for(const tool of allTools)costs.set(tool.name,Math.max(0,await run('',[tool],[])-baseline));
  const memoryFiles=[];for(const file of files)memoryFiles.push({path:file.path,type:file.type,tokens:Math.max(0,await run(file.text,[],[])-baseline)});
  const countedAgents=[];for(const agent of agents)countedAgents.push({agentType:agent.agentType,source:agent.source,tokens:Math.max(0,await run(agent.text,[],[])-baseline)});
  const breakdown={...summary,categories:summary.categories.map(category=>category.kind==="deferred"?{...category,tokens:deferred.reduce((sum,tool)=>sum+(costs.get(tool.name)??0),0)}:category),memoryFiles,agents:countedAgents,mcpTools:summary.mcpTools.map(tool=>({...tool,tokens:costs.get(tool.name)??tool.tokens})),measurement:{kind:'provider',requests,provider:provider.id,...(provider.tokenCountFormat?{format:provider.tokenCountFormat}:{})}};
  return JSON.stringify({breakdown});
 }};
}
