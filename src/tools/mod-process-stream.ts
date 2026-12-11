import { randomUUID } from 'node:crypto';
import { modProcessRun } from './mod-process.js';
import type { Tool, ToolContext } from '../core/types.js';
export interface ProcessChunk { readonly stream: 'stdout' | 'stderr'; readonly text: string }
export interface ProcessExit { readonly code: number | null; readonly signal: string | null }
export type ProcessStream = AsyncGenerator<ProcessChunk, ProcessExit, unknown>;
const tickets=new Map<string,{session:string;stream:ProcessStream;timer:ReturnType<typeof setTimeout>;close():void}>();

export function takeProcessStream(ticket:string,session:string):ProcessStream {
  const entry=tickets.get(ticket);
  if(!entry||entry.session!==session)throw new Error('Stream processo estraneo o scaduto');
  tickets.delete(ticket);clearTimeout(entry.timer);return entry.stream;
}
export const modProcessSpawn:Tool={...modProcessRun,name:'process_spawn',_meta:{ui:{visibility:['app']}},description:'Avvia argv con output in streaming posseduto dal chiamante.',
  handler:async(input,ctx)=>{
    if(!ctx.sessionId)throw new Error('Stream processo senza sessione');
    if(tickets.size>=64)throw new Error('Troppi stream processo non acquisiti');
    const stream=await startProcessStream(input,ctx),ticket=randomUUID();
    const close=()=>{tickets.delete(ticket);clearTimeout(timer);void stream.return({code:null,signal:'SIGTERM'}).catch(()=>{});};
    const timer=setTimeout(close,5000);timer.unref?.();
    tickets.set(ticket,{session:ctx.sessionId,stream,timer,close});
    ctx.signal.addEventListener('abort',close,{once:true});
    return JSON.stringify({ticket});
  }};

export type ProcessControls=Parameters<NonNullable<NonNullable<ToolContext['processStream']>['interactive']>>[0];
export async function startProcessStream(input:Record<string,unknown>,ctx:ToolContext,interactive?:(controls:ProcessControls)=>void):Promise<ProcessStream>{
  const controller=new AbortController(),signal=AbortSignal.any([ctx.signal,controller.signal]);
  let wake=()=>{},done=false,failure:unknown,exit:ProcessExit={code:null,signal:null};
  const chunks:{chunk:ProcessChunk;release():void}[]=[];
  const releases=new Set<()=>void>(),release=()=>{for(const resolve of releases)resolve();releases.clear();};
  let started!:()=>void,failed!:(error:unknown)=>void;
  const ready=new Promise<void>((resolve,reject)=>{started=resolve;failed=reject;});
  const work=modProcessRun.handler(input,{...ctx,signal,processStream:{started,...(interactive?{interactive}:{}),
    chunk:async(stream,text)=>{signal.throwIfAborted();await new Promise<void>(resolve=>{releases.add(resolve);chunks.push({chunk:{stream,text},release:()=>{releases.delete(resolve);resolve();}});wake();});signal.throwIfAborted();}
  }}).then(result=>{
    const data=typeof result==='string'?JSON.parse(result):result.structuredContent;
    exit={code:data?.signal ? null : (data?.exitCode as number??null),signal:data?.signal as string??null};
  },error=>{failure=error;failed(error);}).finally(()=>{done=true;wake();});
  signal.addEventListener('abort',()=>{release();wake();},{once:true});
  try{await ready;}catch(error){controller.abort();await work;throw error;}
  const iterator=(async function*():ProcessStream{
    try{
      while(!done||chunks.length){
        signal.throwIfAborted();
        if(chunks.length){const row=chunks.shift()!;try{yield row.chunk;}finally{row.release();}}
        else await new Promise<void>(resolve=>{wake=resolve;});
      }
      if(failure)throw failure;return exit;
    }finally{controller.abort();release();await work;}
  })();
  return {next:value=>iterator.next(value),throw:async error=>{controller.abort();release();await work;return iterator.throw(error);},
    return:async value=>{controller.abort();release();await work;return iterator.return(value);},[Symbol.asyncIterator](){return this as ProcessStream;}};
}
