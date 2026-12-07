import type {TokenCountRequest,CompletionRequest} from '../core/types.js';
import {toResponsesInput} from './openai-oauth.js';

export async function countOpenAITokens(request:TokenCountRequest,key:string):Promise<number>{
 request.signal.throwIfAborted();if(!key.trim())throw new Error('Chiave API OpenAI mancante per il conteggio token');
 const body=JSON.stringify({model:request.model,instructions:request.system,
  input:toResponsesInput({...request,maxTokens:0} as CompletionRequest),
  tools:request.tools.map(tool=>({type:'function',name:tool.name,description:tool.description,parameters:tool.inputSchema}))});
 if(Buffer.byteLength(body)>64*1024*1024)throw new Error('Richiesta conteggio OpenAI oltre 64 MiB');
 const response=await fetch('https://api.openai.com/v1/responses/input_tokens',{method:'POST',redirect:'error',signal:request.signal,
  headers:{'content-type':'application/json',authorization:'Bearer '+key},body});
 if(!response.ok){await response.body?.cancel();throw new Error('Conteggio token OpenAI non riuscito (HTTP '+response.status+')');}
 const reader=response.body?.getReader();if(!reader)throw new Error('Risposta conteggio OpenAI vuota');
 const chunks:Uint8Array[]=[];let bytes=0;
 try{
  while(true){request.signal.throwIfAborted();const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;
   if(bytes>16384){await reader.cancel();throw new Error('Risposta conteggio OpenAI oltre i limiti');}chunks.push(part.value);
  }
 }finally{reader.releaseLock();}
 request.signal.throwIfAborted();
 let result:unknown;try{result=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new Error('Risposta conteggio OpenAI non valida');}
 const value=result as {object?:unknown;input_tokens?:unknown}|null;
 if(!value||value.object!=='response.input_tokens'||!Number.isSafeInteger(value.input_tokens)||Number(value.input_tokens)<0)throw new Error('Conteggio token OpenAI non valido');
 return Number(value.input_tokens);
}
