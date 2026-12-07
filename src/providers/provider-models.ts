import type { Provider,ProviderModel,ModelDiscoveryOptions } from '../core/types.js';
import {boundedResponseText} from '../core/bounded-response.js';

export function awaitModelDiscovery<T>(work:Promise<T>,signal:AbortSignal):Promise<T>{
 return new Promise((resolve,reject)=>{
  let settled=false;
  const finish=(error:unknown,value?:T)=>{if(settled)return;settled=true;signal.removeEventListener('abort',abort);if(error)reject(error);else resolve(value as T);};
  const abort=()=>finish(signal.reason??new Error('Model discovery cancelled'));
  signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
  void work.then(value=>finish(undefined,value),error=>finish(error));
 });
}

const TTL=5*60_000;
export function parseProviderModels(value:unknown):readonly ProviderModel[]{
 const root=value&&typeof value==='object'?value as Record<string,unknown>:{};
 const rows=Array.isArray(root.data)?root.data:Array.isArray(root.models)?root.models:[];
 const models=new Map<string,ProviderModel>();
 for(const row of rows){
  if(!row||typeof row!=='object')continue;const item=row as Record<string,unknown>;
  const id=item.id??item.name;
  if(typeof id!=='string'||!id||id.length>256||/[\s\x00-\x1f\x7f-\x9f]/.test(id)||item.hidden===true||item.lifecycle==='retired')continue;
  if(models.has(id))continue;
  const label=item.label??item.display_name??item.displayName??item.name??id,description=item.description;
  models.set(id,{id,label:typeof label==='string'?label.replace(/[\x00-\x1f\x7f-\x9f]/g,' ').slice(0,256):id,
   ...(typeof description==='string'?{description:description.replace(/[\x00-\x1f\x7f-\x9f]/g,' ').slice(0,2000)}:{})});
  if(models.size>=20000)break;
 }
 return [...models.values()];
}
export async function fetchProviderModels(endpoint:string,headers:Readonly<Record<string,string>>,signal:AbortSignal,anthropic=false,fetcher:typeof fetch=fetch):Promise<readonly ProviderModel[]|undefined>{
 try{
  const target=new URL(endpoint.replace(/\/$/,'')+'/models');
  if(!['http:','https:'].includes(target.protocol)||target.username||target.password)return undefined;
  const bound=AbortSignal.any([signal,AbortSignal.timeout(6000)]),models=new Map<string,ProviderModel>(),seen=new Set<string>();
  if(anthropic)target.searchParams.set('limit','1000');
  for(let page=0;page<20;page++){
   const response=await fetcher(target,{method:'GET',headers:{accept:'application/json',...headers},signal:bound,redirect:'error'});
   if(!response.ok){await response.body?.cancel();return undefined;}
   const body=JSON.parse(await boundedResponseText(response,8*1024*1024)) as Record<string,unknown>;
   if(!Array.isArray(body.data)&&!Array.isArray(body.models))return undefined;
   const rows=parseProviderModels(body);for(const row of rows)models.set(row.id,row);
   if(body.has_more!==true)return [...models.values()];
   const cursor=body.last_id;
   if(typeof cursor!=='string'||!cursor||seen.has(cursor)||models.size>=20000)return undefined;
   seen.add(cursor);target.searchParams.set('after_id',cursor);
  }
 }catch{if(signal.aborted)throw signal.reason;}
 return undefined;
}

export class LiveModelsProvider implements Provider {
 private rows:readonly ProviderModel[]|undefined;
 private ids:readonly string[]|undefined;
 private labels:Provider['modelLabels'];
 private fetchedAt=0;
 private pending:Promise<readonly ProviderModel[]>|undefined;
 constructor(private readonly inner:Provider){}
 underlyingProvider():Provider{return this.inner;}
 get id(){return this.inner.id;}
 get label(){return this.inner.label;}
 get models(){return this.ids??this.inner.models;}
 get modelsSource():Provider['modelsSource']{return this.rows?'live':this.inner.modelsSource??'fallback';}
 get modelLabels():Provider['modelLabels']{return this.labels??this.inner.modelLabels;}
 get supportsFastMode(){return this.inner.supportsFastMode===true;}
 get countTokens():Provider['countTokens']{return this.inner.countTokens?.bind(this.inner);}
  get tokenCountFormat(): Provider["tokenCountFormat"] { return this.inner.tokenCountFormat; }
 complete:Provider['complete']=request=>this.inner.complete(request);
 async listModels(signal:AbortSignal,options:ModelDiscoveryOptions={}):Promise<readonly ProviderModel[]>{
  signal.throwIfAborted();
  if(!options.force&&this.rows&&Date.now()-this.fetchedAt<TTL)return this.rows;
  if(!this.pending){
   const task=(async()=>{
    try{const listing=await this.inner.listModels?.(signal,options);if(listing===undefined)return this.rows??[];
     const rows=parseProviderModels({data:listing});
     signal.throwIfAborted();this.rows=rows;this.ids=Object.freeze(rows.map(row=>row.id));this.labels=new Map(rows.map(row=>[row.id,row]));this.fetchedAt=Date.now();return rows;
    }catch(error){if(signal.aborted)throw error;return this.rows??[];}
   })();
   this.pending=task;void task.finally(()=>{if(this.pending===task)this.pending=undefined;}).catch(()=>{});
  }
  const result=await awaitModelDiscovery(this.pending,signal);signal.throwIfAborted();return result;
 }
}
