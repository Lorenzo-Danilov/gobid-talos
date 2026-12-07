import type {CompletionRequest,Message} from './types.js';
export interface ModelTextBlock { readonly text: string; readonly cache?: boolean }

export function modelText(value: unknown, limit: number): { text: string; blocks?: readonly ModelTextBlock[] } {
  if (typeof value === "string") {
    if (value.length > limit || Buffer.byteLength(value) > limit * 2) throw new Error("Testo modello oltre i limiti");
    return { text: value };
  }
  if (!Array.isArray(value) || !value.length || value.length > 256 || value.some(block => !block || typeof block !== "object"
    || typeof block.text !== "string" || block.cache !== undefined && typeof block.cache !== "boolean"
    || Object.keys(block).some(key => key !== "text" && key !== "cache"))) throw new Error("Blocchi testo modello non validi");
  const blocks = value.map(block => ({ text: String(block.text), ...(block.cache !== undefined ? { cache: Boolean(block.cache) } : {}) }));
  const text = blocks.map(block => block.text).join("\n");
  if (text.length > limit || Buffer.byteLength(text) > limit * 2) throw new Error("Testo modello oltre i limiti");
  return { text, blocks };
}

export const modelTextSchema = (limit: number) => ({ oneOf: [
  { type: "string", maxLength: limit },
  { type: "array", minItems: 1, maxItems: 256, items: { type: "object", properties: { text: { type: "string" }, cache: { type: "boolean" } }, required: ["text"], additionalProperties: false } },
] });

export function explicitModelBlocks(req:CompletionRequest):{system:readonly ModelTextBlock[];prompt:readonly ModelTextBlock[];target:number}|undefined{
  if(!req.cacheBlocks)return;
  const {system,prompt}=req.cacheBlocks;
  if(!Array.isArray(system)||!Array.isArray(prompt))throw Error('Blocchi modello non validi');
  if([...system,...prompt].filter(block=>block?.cache).length>4)throw Error('Massimo quattro breakpoint cache per richiesta');
  const checkedSystem=system.length?modelText(system,256000):{text:'',blocks:[]};
  const checkedPrompt=modelText(prompt,256000),target=req.messages.length-1,message=req.messages[target];
  if(checkedSystem.text!==req.system||!message||message.role!=='user'||message.content.some(part=>part.type!=='text')
    ||message.content.map(part=>part.type==='text'?part.text:'').join('')!==checkedPrompt.text)throw Error('Blocchi modello non allineati al sistema e al prompt finale');
  return {system:checkedSystem.blocks!,prompt:checkedPrompt.blocks!,target};
}
export function messagesWithModelBlocks(req:CompletionRequest,blocks=explicitModelBlocks(req)):readonly Message[]{
  return blocks?req.messages.map((message,index)=>index===blocks.target?{...message,content:blocks.prompt.map(block=>({type:'text' as const,text:block.text}))}:message):req.messages;
}
