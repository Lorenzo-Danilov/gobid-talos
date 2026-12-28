import type {TokenCountRequest} from '../core/types.js';
import {claudePrompt} from './anthropic.js';
export async function countAnthropicTokens(request:TokenCountRequest,headers:Record<string,string>,prefix?:string,baseUrl='https://api.anthropic.com'):Promise<number>{
 const req={...request,maxTokens:0,messages:request.messages.length?request.messages:[{role:'user' as const,content:[{type:'text' as const,text:'.'}]}]};
 const prompt=claudePrompt(req);
 const response=await fetch(baseUrl+'/v1/messages/count_tokens',{method:'POST',signal:request.signal,
  headers:{'content-type':'application/json','anthropic-version':'2023-06-01',...headers},
  body:JSON.stringify({model:request.model,...(request.system||request.turnContext||prefix?{system:[...(prefix?[{type:'text',text:prefix}]:[]),...prompt.system]}:{}),messages:prompt.messages,...(request.tools.length?{tools:request.tools.map(tool=>({name:tool.name,description:tool.description,input_schema:tool.inputSchema}))}:{})})});
 if(!response.ok)throw new Error('Conteggio token Anthropic non riuscito (HTTP '+response.status+')');
 const result=await response.json() as {input_tokens?:unknown};
 if(!Number.isSafeInteger(result.input_tokens)||Number(result.input_tokens)<0)throw new Error('Conteggio token provider non valido');
 return Number(result.input_tokens);
}
