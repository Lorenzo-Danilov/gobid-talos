import type { MiddlewareRegistry } from '../extensions/middleware.js';
import type { ProcessStream, ProcessChunk, ProcessExit } from '../tools/mod-process-stream.js';
type Data=Record<string,unknown>;
type StreamNext=((input:Data)=>ProcessStream)&{readonly signal:AbortSignal;readonly origin:{plugin:string;tier:string};readonly budget:{ms:number;remainingMs:number};error?:Data;called?:boolean};
type Handler=(input:Data,next:StreamNext)=>ProcessStream|Promise<ProcessStream|{deny:string}>|{deny:string};
interface Entry{plugin:string;handler:Handler;catcher?:Handler;signal:AbortSignal;when?(input:Data):boolean}
const registries=new WeakMap<MiddlewareRegistry,Entry[]>();
export function registerProcessStream(registry:MiddlewareRegistry,entry:Entry):void{
 const entries=registries.get(registry)??[];registries.set(registry,[...entries,entry]);
 entry.signal.addEventListener('abort',()=>registries.set(registry,(registries.get(registry)??[]).filter(value=>value!==entry)),{once:true});
}
export function dispatchProcessStream(registry:MiddlewareRegistry,input:Data,signal:AbortSignal,core:(input:Data,signal:AbortSignal)=>ProcessStream):ProcessStream{
 const entries=(registries.get(registry)??[]).filter(entry=>!entry.signal.aborted);
 const children=new Set<ProcessStream>(),controller=new AbortController(),bound=AbortSignal.any([signal,controller.signal]);
 const dispatch=(index:number,data:Data):ProcessStream=>{
  const entry=entries[index];if(!entry){const child=core(data,bound);children.add(child);return child;}
  if(entry.when&&!entry.when(data))return dispatch(index+1,data);
  let remaining=10000,started=0,pauses=0,timer:ReturnType<typeof setTimeout>|undefined,fail:(error:unknown)=>void=()=>{};
  let recovering=false,called=false,lastChild:ProcessStream|undefined,lastExit:ProcessExit|undefined;
  const stop=()=>{if(timer)clearTimeout(timer);timer=undefined;if(!pauses&&started)remaining-=Date.now()-started;started=0;};
  const start=()=>{if(bound.aborted||entry.signal.aborted)return;started=Date.now();timer=setTimeout(()=>fail(new Error('Timeout process.spawn per chunk')),Math.max(0,remaining));};
  const pause=async<T>(fn:()=>Promise<T>):Promise<T>=>{if(!pauses)stop();pauses++;try{return await fn();}finally{pauses--;if(!pauses)start();}};
  const next=Object.assign((value:Data)=>{
   called=true;const child=recovering&&lastChild?lastChild:dispatch(index+1,value);lastChild=child;
   return {next:async(value:unknown)=>pause(async()=>{const step=await child.next(value);if(step.done)lastExit=step.value;return step;}),
    return:(value:ProcessExit)=>pause(()=>child.return(value)),throw:(error:unknown)=>pause(()=>child.throw(error)),[Symbol.asyncIterator](){return this;}} as ProcessStream;
  },{signal:bound,origin:registry.currentOrigin(),budget:{ms:10000,get remainingMs(){return Math.max(0,remaining-(started?Date.now()-started:0));}}}) as StreamNext;
  return (async function*():ProcessStream{
   let result:Awaited<ReturnType<Handler>>|undefined;
   const abort=AbortSignal.any([bound,entry.signal]);
   while(true){
    abort.throwIfAborted();let cancel=()=>{};
    try{
     remaining=recovering?1000:10000;
     const step=await Promise.race([(async()=>{
      if(!result){result=await registry.withOrigin({plugin:entry.plugin,tier:'user'},async()=>(recovering?entry.catcher!:entry.handler)(data,next));
       if(result&&'deny'in result)throw new Error(result.deny);
       if(!result||typeof result.next!=='function')throw new Error('process.spawn richiede un generatore');children.add(result);}
      return (result as ProcessStream).next();
     })(),new Promise<never>((_,reject)=>{fail=reject;cancel=()=>reject(abort.reason);abort.addEventListener('abort',cancel,{once:true});start();})]);
     if(step.done){const exit=step.value??lastExit??{code:null,signal:null};if(!(exit.code===null||Number.isInteger(exit.code))||!(exit.signal===null||typeof exit.signal==='string'))throw new Error('Esito process.spawn non valido');return exit;}
     const chunk=step.value as ProcessChunk;
     if(!chunk||!['stdout','stderr'].includes(chunk.stream)||typeof chunk.text!=='string'||chunk.text.length>1048576)throw new Error('Chunk process.spawn non valido');
     stop();yield chunk;
    }catch(error){
     if(abort.aborted||recovering||!entry.catcher)throw error;
     recovering=true;next.error={kind:String(error).includes('Timeout')?'timeout':'throw',message:String(error),budget:1000};next.called=called;result=undefined;
    }finally{stop();abort.removeEventListener('abort',cancel);}
   }
  })();
 };
 const iterator=dispatch(0,input);
 let closing:Promise<void>|undefined;
 const close=():Promise<void>=>closing??=Promise.resolve().then(async()=>{
  controller.abort(new Error('Stream processo chiuso'));
  await Promise.allSettled([...children].reverse().map(child=>child.return({code:null,signal:'SIGTERM'})));
 });
 bound.addEventListener('abort',()=>{void close();},{once:true});
 return {next:async value=>{try{const step=await iterator.next(value);if(step.done)await close();return step;}catch(error){await close();throw error;}},
  return:async value=>{await close();return iterator.return(value);},throw:async error=>{await close();return iterator.throw(error);},[Symbol.asyncIterator](){return this;}};
}
