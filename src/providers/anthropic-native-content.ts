import {nativeContentDigest as digest} from '../core/native-content-digest.js';
import type {ContentPart,Message,NativeModelContent} from '../core/types.js';

export class AnthropicContentCollector{
 private readonly blocks=new Map<number,{block:Record<string,unknown>;json:string;closed:boolean}>();
 private invalid=false;private terminal=false;private bytes=0;
 push(event:Record<string,unknown>):void{
  if(this.invalid)return;
  if(event.type==='message_stop'){this.terminal=true;return;}
  if(!['content_block_start','content_block_delta','content_block_stop'].includes(String(event.type)))return;
  const index=event.index;if(!Number.isSafeInteger(index)||Number(index)<0||Number(index)>=1024){this.invalid=true;return;}
  if(event.type==='content_block_start'){
   const block=event.content_block;
   if(!block||typeof block!=='object'||Array.isArray(block)||typeof (block as Record<string,unknown>).type!=='string'||this.blocks.has(Number(index))){this.invalid=true;return;}
   this.bytes+=Buffer.byteLength(JSON.stringify(block));
   if(this.bytes>4*1024*1024){this.invalid=true;return;}
   this.blocks.set(Number(index),{block:structuredClone(block) as Record<string,unknown>,json:'',closed:false});return;
  }
  const entry=this.blocks.get(Number(index));if(!entry||entry.closed){this.invalid=true;return;}
  if(event.type==='content_block_stop'){
   if(entry.json){try{entry.block.input=JSON.parse(entry.json);}catch{this.invalid=true;return;}}
   if(entry.block.type==='thinking'&&(typeof entry.block.thinking!=='string'||typeof entry.block.signature!=='string'||!entry.block.signature)){this.invalid=true;return;}
   entry.closed=true;return;
  }
  const delta=event.delta as Record<string,unknown>|undefined;
  if(delta?.type==='citations_delta'){
   const citation=delta.citation;
   if(entry.block.type!=='text'||!citation||typeof citation!=='object'||Array.isArray(citation)){this.invalid=true;return;}
   this.bytes+=Buffer.byteLength(JSON.stringify(citation));if(this.bytes>4*1024*1024){this.invalid=true;return;}
   entry.block.citations=[...(Array.isArray(entry.block.citations)?entry.block.citations:[]),structuredClone(citation)];return;
  }
  const fields:Record<string,string>={text_delta:'text',thinking_delta:'thinking',signature_delta:'signature',input_json_delta:'partial_json'};
  const field=delta&&fields[String(delta.type)];
  if(!field||typeof delta![field]!=='string'){this.invalid=true;return;}
  const value=delta![field] as string;this.bytes+=Buffer.byteLength(value);
  if(this.bytes>4*1024*1024){this.invalid=true;return;}
  const expected=field==='text'?['text']:field==='partial_json'?['tool_use','server_tool_use']:['thinking'];
  if(!expected.includes(String(entry.block.type))){this.invalid=true;return;}
  if(field==='partial_json')entry.json+=value;else entry.block[field]=String(entry.block[field]??'')+value;
 }
 finish(model:string,content:readonly ContentPart[]):NativeModelContent|undefined{
  const entries=[...this.blocks].sort(([a],[b])=>a-b);
  if(!model||this.invalid||!this.terminal||!entries.length||entries.some(([index,value],i)=>index!==i||!value.closed))return;
  const blocks=entries.map(([,value])=>value.block);
  const text=blocks.filter(block=>block.type==='text').map(block=>block.text??'').join('');
  const normalized:ContentPart[]=[...(text?[{type:'text' as const,text}]:[]),...blocks.filter(block=>block.type==='tool_use').map(block=>({type:'tool_call' as const,id:String(block.id),name:String(block.name),input:block.input as Record<string,unknown>}))];
  if(digest(normalized)!==digest(content))return;
  return {format:'anthropic',model,contentDigest:digest(content),blocks:structuredClone(blocks)};
 }
}

const REPLAYABLE=['text','thinking','redacted_thinking','tool_use','server_tool_use','advisor_tool_result'];
export const ADVISOR_BLOCK_TYPES:readonly string[]=['server_tool_use','advisor_tool_result'];

export function nativeAnthropicReplay(message:Message,model:string):readonly Record<string,unknown>[]|undefined{
 const native=message.nativeContent;
 if(message.role!=='assistant'||!native||native.format!=='anthropic'||native.model!==model||native.contentDigest!==digest(message.content)||!Array.isArray(native.blocks)||native.blocks.some(block=>!block||typeof block!=='object'||Array.isArray(block))||native.blocks.some(block=>!REPLAYABLE.includes(String(block.type))))return;
 return structuredClone(native.blocks);
}
