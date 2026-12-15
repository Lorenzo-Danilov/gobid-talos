import type {MiddlewareRegistry,MiddlewareData,MiddlewareNext} from '../extensions/middleware.js';
import type {ToolContext} from '../core/types.js';
import {hookToolContext} from '../hooks/tool-context.js';
import {isDeepStrictEqual} from 'node:util';
type Data=Record<string,unknown>;
const text=(value:unknown):value is string|null=>value===null||typeof value==='string'&&value.length<=2_000_000&&!value.includes('\0');
export function promptLifecycleContinuation(event:string,input:Data,next:MiddlewareNext):MiddlewareNext{
 const keys=event==="prompt.edit"?["text","cursor","origin"]:event==='prompt.section'?['name']:event==='prompt.attachment'?['type','origin','agentId']:event==='prompt.compose'?['model','promptModel','surfaces','tools']:[];
 return Object.assign((final:MiddlewareData)=>{
  for(const key of keys)if(final[key]!==undefined&&!isDeepStrictEqual(final[key],input[key]))throw new Error('Identità '+event+' immutabile');
  return next({...final,...Object.fromEntries(keys.map(key=>[key,input[key]]))});
 },next);
}
function validEdit(input:Data):Data{
 if(typeof input.text!=="string"||typeof input.inputText!=="string"||!Number.isInteger(input.start)||!Number.isInteger(input.end)||Number(input.start)<0||Number(input.end)<Number(input.start)||Number(input.end)>input.text.length)throw new Error("Modifica prompt.edit non valida");
 return{text:input.text.slice(0,Number(input.start))+input.inputText+input.text.slice(Number(input.end)),cursor:Number(input.start)+input.inputText.length};
}
function checkEventResult(event:string,result:unknown):void{
 if(!result||typeof result!=='object'||Array.isArray(result))throw new Error('Risultato '+event+' non valido');
 const row=result as Data;
 if(event==='prompt.edit'){
  if(typeof row.text!=='string'||row.text.length>256000||!Number.isInteger(row.cursor)||Number(row.cursor)<0||Number(row.cursor)>row.text.length)throw new Error('Risultato prompt.edit non valido');
 }else if(event==='prompt.section'||event==='prompt.attachment'){if(!text(row.text))throw new Error('Testo '+event+' non valido');}
 else if(event==='prompt.context'){
  if(!Array.isArray(row.blocks)||row.blocks.length>128||row.blocks.some(b=>!b||typeof b!=='object'||typeof b.name!=='string'||!text(b.text)))throw new Error('Blocchi prompt.context non validi');
 }else if(event==='prompt.compose'){
  if(!Array.isArray(row.sections)||row.sections.length>128||new Set(row.sections.map(s=>s?.id)).size!==row.sections.length||row.sections.some(s=>!s||typeof s.id!=='string'||!text(s.text)||!['shared','session'].includes(s.scope)))throw new Error('Sezioni prompt.compose non valide');
 }
}
export async function promptLifecycleEvent(registry:MiddlewareRegistry,event:string,input:Data,signal:AbortSignal,ctx?:ToolContext,core?:()=>Promise<Data>):Promise<Data>{
 const run=()=>registry.dispatch(event,input,async final=>core?core():event==='prompt.compose'?{sections:[]} :event==='prompt.context'?{blocks:final.blocks}:event==='prompt.edit'?validEdit(final):{text:final.text},
  {signal,validateResult:value=>checkEventResult(event,value)});
 return await (ctx?hookToolContext.run(ctx,run):run()) as Data;
}
export async function composeModPrompt(registry:MiddlewareRegistry,facts:{model:string;promptModel?:string;system:string;context?:string;surfaces:readonly string[];tools:readonly unknown[]},signal:AbortSignal,ctx?:ToolContext):Promise<{system:string;context:string;sections:unknown[]}>{
 if(!['prompt.compose','prompt.section','prompt.context'].some(e=>registry.has(e)))return{system:facts.system,context:facts.context??'',sections:[{id:'instructions',text:facts.system,scope:'shared'}]};
 const section=await promptLifecycleEvent(registry,'prompt.section',{name:'instructions',text:facts.system},signal,ctx);
 const input={model:facts.model,promptModel:facts.promptModel??facts.model,surfaces:facts.surfaces,tools:facts.tools};
 const composed=await promptLifecycleEvent(registry,'prompt.compose',input,signal,ctx,async()=>({sections:section.text===null?[]:[{id:'instructions',text:section.text,scope:'shared'}]}));
 const context=await promptLifecycleEvent(registry,'prompt.context',{blocks:facts.context?[{name:'turn_context',text:facts.context}]:[]},signal,ctx);
 return{system:(composed.sections as Data[]).filter(s=>s.text!==null).map(s=>s.text).join('\n\n'),context:(context.blocks as Data[]).filter(b=>b.text!==null).map(b=>b.text).join('\n\n'),sections:composed.sections as unknown[]};
}
