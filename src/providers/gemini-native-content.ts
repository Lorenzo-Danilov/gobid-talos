import {nativeContentDigest} from '../core/native-content-digest.js';
import type {ContentPart,Message,NativeModelContent} from '../core/types.js';

export class GeminiContentCollector{
 private parts:Record<string,unknown>[]=[];private bytes=0;private invalid=false;
 push(part:unknown):void{
  if(this.invalid)return;
  if(!part||typeof part!=='object'||Array.isArray(part)){this.invalid=true;return;}
  this.bytes+=Buffer.byteLength(JSON.stringify(part));
  if(this.bytes>4*1024*1024||this.parts.length>=4096){this.invalid=true;this.parts=[];return;}
  this.parts.push(structuredClone(part) as Record<string,unknown>);
 }
 finish(model:string,content:readonly ContentPart[]):NativeModelContent|undefined{
  if(this.invalid||!model||!this.parts.length)return;
  return {format:'gemini',model,contentDigest:nativeContentDigest(content),blocks:this.parts};
 }
}
export function nativeGeminiReplay(message:Message,model:string|undefined):readonly Record<string,unknown>[]|undefined{
 const native=message.nativeContent;
 if(message.role!=='assistant'||!native||native.format!=='gemini'||native.model!==model||native.contentDigest!==nativeContentDigest(message.content))return;
 if(!Array.isArray(native.blocks)||native.blocks.some(part=>!part||typeof part!=='object'||Array.isArray(part)))return;
 for(const part of native.blocks){
  if(!Object.hasOwn(part,'text')&&!Object.hasOwn(part,'functionCall')&&!part.thoughtSignature)return;
  if(Object.keys(part).some(key=>!['text','thought','thoughtSignature','functionCall'].includes(key))
   ||part.text!==undefined&&typeof part.text!=='string'||part.thought!==undefined&&typeof part.thought!=='boolean'
   ||part.thoughtSignature!==undefined&&typeof part.thoughtSignature!=='string')return;
  if(part.functionCall!==undefined){
   const call=part.functionCall as Record<string,unknown>|null;
   if(!call||typeof call!=='object'||Array.isArray(call)||Object.keys(call).some(key=>!['name','args','id'].includes(key))||typeof call.name!=='string'||call.args!==undefined&&(!call.args||typeof call.args!=='object'||Array.isArray(call.args)))return;
  }
 }
 return structuredClone(native.blocks);
}
