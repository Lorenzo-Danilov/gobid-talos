import {isDeepStrictEqual} from "node:util";
import {createHash} from 'node:crypto';
import {nativeContentDigest} from '../core/native-content-digest.js';
import type {CompletionRequest,ContentPart,Message,NativeModelContent} from '../core/types.js';
type Item=Record<string,unknown>;
const record=(value:unknown):value is Item=>!!value&&typeof value==='object'&&!Array.isArray(value);
const requestDigest=(request:CompletionRequest,messages:readonly Message[])=>createHash('sha256').update(JSON.stringify({system:request.system,turnContext:request.turnContext??'',tools:request.tools,cacheBlocks:request.cacheBlocks,effort:request.effort??'',toolChoice:request.toolChoice??'auto',messages})).digest('hex');

export class ResponsesContentCollector{
 private readonly done=new Map<number,Item>();private invalid=false;private bytes=0;
 private terminal=false;private final:Item[]|undefined;
 push(event:Item):void{
  if(this.invalid)return;
  if(event.type==='response.output_item.done'){
   const index=event.output_index,item=event.item;
   if(!Number.isSafeInteger(index)||Number(index)<0||Number(index)>=1024||this.done.has(Number(index))||!record(item)||typeof item.type!=='string'){this.invalid=true;return;}
   this.bytes+=Buffer.byteLength(JSON.stringify(item));if(this.bytes>4*1024*1024){this.invalid=true;return;}
   this.done.set(Number(index),structuredClone(item));
  }else if(event.type==='response.completed'){
   const response=event.response;if(!record(response)||response.status!==undefined&&response.status!=='completed'){this.invalid=true;return;}
   this.terminal=true;
   if(response.output!==undefined){
    if(!Array.isArray(response.output)||response.output.length>1024||!response.output.every(item=>record(item)&&typeof item.type==='string')||Buffer.byteLength(JSON.stringify(response.output))>4*1024*1024){this.invalid=true;return;}
    this.final=structuredClone(response.output) as Item[];
   }
  }
 }
 finish(request:CompletionRequest|undefined,content:readonly ContentPart[],scope?:"chatgpt",account?:string):NativeModelContent|undefined{
  if(!request||scope!=="chatgpt"||this.invalid||!this.terminal)return;
  const entries=[...this.done].sort(([a],[b])=>a-b);
  if(!this.final&&entries.some(([index],i)=>index!==i))return;
  if(this.final&&entries.some(([index,item])=>{
   const snapshot=this.final![index];if(!snapshot)return true;
   return Object.keys(item).some(key=>Object.hasOwn(snapshot,key)&&!(key==='encrypted_content'&&snapshot[key]==null)&&!isDeepStrictEqual(item[key],snapshot[key]));
  }))return;
  const items=this.final?this.final.map((item,index)=>this.done.get(index)??item):entries.map(([,item])=>item);if(!items.length)return;
  if(items.some(item=>item.status!==undefined&&item.status!==null&&item.status!=='completed'))return;
  let text='';const calls:ContentPart[]=[];
  try{
   for(const item of items){
    if(item.type==='message'){
     if(item.role!=='assistant'||!Array.isArray(item.content))return;
     for(const part of item.content){if(!record(part))return;if(part.type==='output_text'){if(typeof part.text!=='string')return;text+=part.text;}else return;}
    }else if(item.type==='function_call'){
     if(typeof item.call_id!=='string'||typeof item.name!=='string'||typeof item.arguments!=='string')return;
     const input=JSON.parse(item.arguments);if(!record(input))return;
     calls.push({type:'tool_call',id:item.call_id,name:item.name,input});
    }
   }
  }catch{return;}
  const normalized:ContentPart[]=[...(text?[{type:'text' as const,text}]:[]),...calls];
  if(nativeContentDigest(normalized)!==nativeContentDigest(content))return;
  return {format:'responses',scope,...(account?{account}:{}),model:request.model,contentDigest:nativeContentDigest(content),requestDigest:requestDigest(request,request.messages),blocks:structuredClone(items)};
 }
}

export function nativeResponsesReplay(message:Message,request:CompletionRequest,index:number,scope?:"chatgpt",account?:string):readonly Item[]|undefined{
 const native=message.nativeContent;
 if(message.role!=='assistant'||!native||native.format!=='responses'||scope!=='chatgpt'||native.scope!==scope||(native.account&&account&&native.account!==account)||native.model!==request.model||native.contentDigest!==nativeContentDigest(message.content)
  ||native.requestDigest!==requestDigest(request,request.messages.slice(0,index))||!Array.isArray(native.blocks)||native.blocks.length>1024)return;
 for(const item of native.blocks){
  if(!record(item)||item.status!==undefined&&item.status!==null&&item.status!=='completed')return;
  if(item.type==='reasoning'){if(typeof item.encrypted_content!=='string'||!item.encrypted_content)return;}
  else if(item.type==='message'){if(item.role!=='assistant'||!Array.isArray(item.content)||item.content.some(part=>!record(part)||part.type!=='output_text'||typeof part.text!=='string'))return;}
  else if(item.type==='function_call'){if(typeof item.call_id!=='string'||typeof item.name!=='string'||typeof item.arguments!=='string')return;}
  else return;
 }
 return structuredClone(native.blocks);
}
