import {estimateTokens} from '../core/token-estimate.js';
import type {ToolHandlerOutput} from '../core/types.js';
import {protocolError,protocolResult} from './protocol-catalog.js';
type Data=Record<string,unknown>;
export async function resolvePage(options:{offset:number;limit:number;total:number;budget:number;revision:string;
 load(index:number):Promise<unknown>;data(rows:readonly unknown[],next:number|null):Data;currentRevision():string;error?:boolean;
 optional?:{readonly data:Data;readonly fallback:Data}}):Promise<ToolHandlerOutput>{
 const {offset,limit,total,budget}=options;
 const rows:unknown[]=[];const end=Math.min(total,offset+limit);
 const stale=()=>options.currentRevision()!==options.revision;
 for(let index=offset;index<end;index++){
  const row=await options.load(index);
  if(stale())return protocolError('stale_contract','The catalog changed while resolving. Restart from offset 0.',{revision:options.currentRevision()});
  const candidate=options.data([...rows,row],index+1<total?index+1:null);
  const required=estimateTokens(JSON.stringify(candidate));
  if(required>budget){
   if(rows.length)break;
   return protocolResult({status:'budget_exceeded',detail:required<=32000?'One complete entry needs a larger schema_budget. Retry the same selection and offset with retry fields.':'One complete entry exceeds the maximum schema_budget; its schema cannot be split safely.',
    required_tokens:required,schema_budget:budget,revision:options.revision,offset,
    ...(required<=32000?{retry:{offset,schema_budget:required,revision:options.revision}}:{})},required>32000);
  }
  rows.push(row);
 }
 if(stale())return protocolError('stale_contract','The catalog changed while resolving. Restart from offset 0.',{revision:options.currentRevision()});
 const next=offset+rows.length<total?offset+rows.length:null,data=options.data(rows,next);
 const required=estimateTokens(JSON.stringify(data));
 if(required>budget)return protocolResult({status:'budget_exceeded',detail:'Page metadata needs a larger schema_budget.',required_tokens:required,schema_budget:budget,revision:options.revision,offset},false);
 return protocolResult(withOptional(data,options.optional,budget),options.error===true);
}
function withOptional(data:Data,optional:{readonly data:Data;readonly fallback:Data}|undefined,budget:number):Data{
 if(!optional)return data;
 const full={...data,...optional.data};
 if(estimateTokens(JSON.stringify(full))<=budget)return full;
 const reduced={...data,...optional.fallback};
 return estimateTokens(JSON.stringify(reduced))<=budget?reduced:data;
}
