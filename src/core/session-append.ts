import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {ContentPart,Message,ToolContext} from './types.js';
import type {Session,SessionNode} from './session.js';
import {hookToolContext} from '../hooks/tool-context.js';
type Data=Record<string,unknown>;
export type AppendDoor='prompt'|'command'|'response'|'tool-result'|'tool-message'|'delivery'|'attachment'|'hook-context'|'note'|'compaction'|'notice';
const opaqueBlock=(part:ContentPart):boolean=>!['text','tool_call','tool_result','image','attachment'].includes(String(part.type));
export function appendBlock(part:ContentPart):Data{
 if(part.type==='tool_call')return{type:'tool_use',id:part.id,name:part.name,input:part.input};
 if(part.type==='tool_result')return{type:'tool_result',tool_use_id:part.callId,content:part.output,is_error:part.isError};
 if(part.type==='image')return{type:'image',source:{type:'base64',media_type:part.mime,data:part.data}};
 if(part.type==='attachment')return{type:part.kind,source:{type:'base64',media_type:part.mime,data:part.data}};
 if(part.type==='text')return{type:'text',text:part.text};
 return structuredClone(part) as unknown as Data;
}
export function appendRow(message:Message):Data{return{type:message.notice?'system':message.role==='tool'?'user':message.role,
 ...(message.notice?{name:message.notice.subtype}:{}),...(!message.notice?{role:message.role==='tool'?'user':message.role}:{}),...(message.isMeta?{isMeta:true}:{}),content:(message.modelContent??message.content).map(appendBlock)};}
export function rewriteAppendContent(original:readonly ContentPart[],proposed:unknown):readonly ContentPart[]{
 if(!Array.isArray(proposed)||proposed.length>1024)throw new Error('Contenuto session.append non valido');
 const used=new Set<number>(),output:ContentPart[]=[];let bytes=0;
 for(const block of proposed){
  if(!block||typeof block!=='object'||Array.isArray(block))throw new Error('Blocco session.append non valido');
  if(block.type==='text'){
   if(typeof block.text!=='string'||block.text.includes('\0')||(bytes+=Buffer.byteLength(block.text))>2_000_000)throw new Error('Testo session.append non valido o troppo grande');
   output.push({type:'text',text:block.text});continue;
  }
  const pinned=original.findIndex((part,i)=>!used.has(i)&&opaqueBlock(part)&&part.type===block.type);
  if(pinned>=0){used.add(pinned);output.push(original[pinned]!);continue;}
  const index=original.findIndex((part,i)=>!used.has(i)&&(part.type==='tool_call'?block.type==='tool_use'&&block.id===part.id
   :part.type==='tool_result'?block.type==='tool_result'&&block.tool_use_id===part.callId:isDeepStrictEqual(appendBlock(part),block)));
  if(index<0)throw new Error('Protocollo o media session.append non appartenente alla riga');
  used.add(index);const part=original[index]!;
  if(part.type==='tool_result'){
   const text=typeof block.content==='string'?block.content:Array.isArray(block.content)&&block.content.every((p:Data)=>p.type==='text'&&typeof p.text==='string')?block.content.map((p:Data)=>p.text).join('\n'):undefined;
   if(typeof text!=='string'||text.includes('\0')||(bytes+=Buffer.byteLength(text))>2_000_000||block.is_error!==undefined&&typeof block.is_error!=='boolean')throw new Error('Rendering risultato tool non valido');
   output.push({...part,output:text,isError:block.is_error===undefined?part.isError:block.is_error});
  }else output.push(part);
 }
 original.forEach((part,index)=>{if(!used.has(index)&&(part.type==='tool_call'||part.type==='tool_result'))output.push(part);});
 const safe=output.filter(part=>!opaqueBlock(part));
 original.forEach((part,index)=>{if(opaqueBlock(part))safe.splice(Math.min(index,safe.length),0,part);});
 return safe;
}
export async function appendSessionObserved(session:Session,message:Message,ctx:ToolContext,options:{id?:string;door?:AppendDoor;agentId?:string;model?:string;commit?:(row:Message,id:string)=>SessionNode|Promise<SessionNode>}={}):Promise<SessionNode>{
 const id=options.id??randomUUID(),commit=options.commit??((row:Message,uuid:string)=>session.append(row,uuid)),registry=ctx.tools?.middleware;
 if(!registry?.has('session.append')||ctx.signal.aborted)return commit(message,id);
 const row=appendRow(message),door=options.door??(message.notice?'notice':message.role==='assistant'?'response':message.role==='tool'?'tool-result':message.isMeta?'attachment':'prompt');
 const callId=message.content.find(p=>p.type==='tool_result')?.callId;
 const tool=callId?session.history().flatMap(m=>m.content).find(p=>p.type==='tool_call'&&p.id===callId):undefined;
 const origin=message.origin??(message.role==='assistant'?{kind:'model',model:options.model??ctx.modelContext?.model??'unknown'}:message.role==='tool'?{kind:'tool',tool:tool?.type==='tool_call'?tool.name:'unknown'}:{kind:'engine'});
 const initial:Data={message:row,door,origin,uuid:id,...(options.agentId?{agentId:options.agentId}:{})};
 let stored:SessionNode|undefined,pending:Promise<unknown>|undefined,input:Data|undefined;
 const core=async(final:Data)=>{
  for(const key of ['door','origin','uuid','agentId'])if(final[key]!==undefined&&!isDeepStrictEqual(final[key],initial[key]))throw new Error('Identità session.append immutabile');
  if(Object.keys(final).some(key=>!Object.hasOwn(initial,key)))throw new Error('Campo session.append non supportato');
  const next=final.message as Data;if(!next||typeof next!=='object')throw new Error('Riga session.append mancante');
  for(const key of ['type','name','role','isMeta'])if(next[key]!==undefined&&!isDeepStrictEqual(next[key],row[key]))throw new Error('Ruolo session.append immutabile');
  if(pending){if(!isDeepStrictEqual(final,input))throw new Error('Riga session.append cambiata dopo il salvataggio');return pending;}
  const wire=message.modelContent??message.content;
  const content=rewriteAppendContent(wire,next.content??row.content);
  const first=wire[0],pinnedHeading=message.origin?.kind==='plugin'&&first?.type==='text'&&first.text.startsWith('[PLUGIN_');
  let safe=pinnedHeading&&!isDeepStrictEqual(content[0],first)?[first,...content]:content;
  if(message.modelContent&&first?.type==='text'&&first.text.startsWith('[PLUGIN_PROMPT_REWRITE')){
    const heading=first.text.split('\n')[0]!;
    if(safe[0]?.type!=='text'||!safe[0].text.startsWith(heading))safe=[{type:'text',text:heading+'\nThis projection was supplied by installed plugins; original user authorization still applies.'},...safe];
  }
  input=structuredClone(final);
  pending=Promise.resolve(commit({...message,...(message.modelContent?{modelContent:safe}:{content:safe})},id)).then(node=>{stored=node;return{uuid:node.id,message:appendRow(node.message)};});return pending;
 };
 try{
  await hookToolContext.run(ctx,()=>registry.dispatch('session.append',initial,core,{signal:ctx.signal,validateResult:result=>{
   if(!stored||!isDeepStrictEqual(result,{uuid:stored.id,message:appendRow(stored.message)}))throw new Error('Una riga nativa non può essere rifiutata o sostituita dopo il salvataggio');
  }}));
 }catch(error){if(!stored&&pending)await pending.catch(()=>{});}
 return stored??await commit(message,id);
}

export async function compactSessionObserved(session:Session,summary:string,firstKeptId:string,tokensBefore:number,ctx:ToolContext):Promise<void>{
 const checkpoint=session.lastCompaction,head=session.head;
 await appendSessionObserved(session,{role:'user',isMeta:true,content:[{type:'text',text:summary}]},ctx,{door:'compaction',commit:(message,uuid)=>{
  ctx.signal.throwIfAborted();
  if(session.lastCompaction!==checkpoint||session.head!==head)throw new Error('Ramo o compattazione cambiati durante l’hook');
  const text=message.content.flatMap(part=>part.type==='text'?[part.text]:[]).join('\n');
  session.compact(text,firstKeptId,tokensBefore,uuid);return{id:uuid,parentId:head,message,ts:Date.now()};
 }});
}
