import type {ContentPart,ToolContext} from '../core/types.js';
import {invokeToolCall} from '../core/tool-executor.js';
import {basename} from 'node:path';
import {imageMimeOf} from '../core/image-mime.js';
export async function ingestPromptAttachments(value:unknown,ctx:ToolContext):Promise<readonly ContentPart[]>{
 if(value===undefined)return[];
 if(!Array.isArray(value)||value.length>16)throw new Error('Allegati prompt non validi');
 let bytes=0;const parts:ContentPart[]=[];
 for(const row of value){
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(key=>!['type','mediaType','filename','path','data','text'].includes(key))||!['image','audio','document'].includes(row.type))throw new Error('Allegato prompt non valido');
  if(row.filename!==undefined&&(typeof row.filename!=='string'||row.filename.length>255||/[\x00-\x1f/\\]/.test(row.filename)))throw new Error('Nome allegato non valido');
  if(row.mediaType!==undefined&&(typeof row.mediaType!=='string'||!/^[-\w.+]+\/[-\w.+]+$/.test(row.mediaType)))throw new Error('MIME allegato non valido');
  if([row.path,row.data,row.text].filter(v=>v!==undefined).length!==1)throw new Error('Un allegato richiede una sola sorgente: path, data base64 o text');
  let data:string;
  if(row.path!==undefined){
   if(typeof row.path!=='string')throw new Error('Percorso allegato non valido');
   const result=await invokeToolCall({type:'tool_call',id:'plugin-attachment',name:'read_file',input:{path:row.path,structured:true,as:'bytes'}},ctx);
   if(result.isError||typeof result.structuredContent?.base64!=='string')throw new Error(result.output);
   data=result.structuredContent.base64;
  }else if(row.text!==undefined){if(row.type!=='document'||typeof row.text!=='string')throw new Error('text disponibile solo per documenti');data=Buffer.from(row.text).toString('base64');}
  else{if(typeof row.data!=='string'||! /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(row.data))throw new Error('Base64 allegato non valido');data=row.data;}
  const payload=Buffer.from(data,'base64');if(payload.toString('base64')!==data)throw new Error('Base64 allegato non canonico');
  bytes+=payload.length;if(!payload.length||bytes>16*1024*1024)throw new Error('Allegati vuoti o oltre 16 MiB');
  const filename=row.filename??(row.path?basename(row.path):undefined);
  if(row.type==='image'){const mime=imageMimeOf(data,row.mediaType??'image/png');if(!["image/png","image/jpeg","image/gif","image/webp"].includes(mime)||payload.length>5*1024*1024)throw new Error("Formato o dimensione immagine non supportati");parts.push({type:'image',data,mime,...(filename?{filename}:{})});}
  else{const mime=row.mediaType??(row.text!==undefined?'text/plain':row.type==='document'?'application/pdf':'audio/wav');
   if(row.text!==undefined||mime.startsWith('text/')||mime==='application/json'){if(!Buffer.from(payload.toString('utf8')).equals(payload))throw new Error('Documento UTF8 non valido');parts.push({type:'text',text:payload.toString('utf8'),attachment:{type:'document',mediaType:mime,...(filename?{filename}:{})}});}
   else parts.push({type:'attachment',kind:row.type,mime,data,...(filename?{filename}:{})});
  }
 }
 return parts;
}
