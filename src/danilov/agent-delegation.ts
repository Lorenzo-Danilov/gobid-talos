import {randomUUID} from 'node:crypto';
import {runtimeEvents} from '../core/runtime-events.js';
import type {Harness} from '../core/bootstrap.js';
import type {AgentEvent,AgentStartResult,SpawnAgentSpec,SpawnKingdomOptions,SpawnKingdom,ToolContext} from '../core/types.js';
import {kingdomLive} from './kingdom-live.js';
import {teamsForSession} from './team-session.js';

export interface DelegationContext{readonly depth:number;readonly maxDepth:number;readonly budget:{remaining:number}}
const bounded=(value:string|undefined,fallback:number,max:number)=>{const n=Number(value);return Number.isInteger(n)&&n>0?Math.min(n,max):fallback;};
export function delegationContext(env:NodeJS.ProcessEnv):DelegationContext{
 return {depth:0,maxDepth:bounded(env.TALOS_KINGDOM_MAX_DEPTH,3,5),budget:{remaining:bounded(env.TALOS_AGENT_MAX_DESCENDANTS,32,128)}};
}
export interface WorkerTurnReport{readonly ok:boolean;readonly summary:string;readonly error?:string}
export function nestedAgentSpawner(options:{
 context:DelegationContext;harness():Harness;signal:AbortSignal;turnSignal():AbortSignal;
 kingdomId:string;slug:string;confirm:ToolContext['confirm'];ask?:ToolContext['ask'];
 sink(event:AgentEvent):void;
}){
 const context={...options.context,depth:options.context.depth+1};let pending=0;
 const wake=()=>{const handle=setImmediate(()=>{if(!options.signal.aborted&&!options.turnSignal().aborted)kingdomLive.wake(options.kingdomId,options.slug);});handle.unref?.();};
 const spawn:SpawnKingdom=Object.assign(async(specs:readonly SpawnAgentSpec[],kopts?:SpawnKingdomOptions)=>{
  options.signal.throwIfAborted();options.turnSignal().throwIfAborted();
  if(context.depth>=context.maxDepth)throw new Error('Profondità massima degli agenti raggiunta ('+context.maxDepth+')');
  if(!specs.length||specs.length>context.budget.remaining)throw new Error('Budget di delega esaurito: '+context.budget.remaining+' agenti disponibili');
  context.budget.remaining-=specs.length;
  const leases=specs.map(spec=>{
   pending++;let closed=false,started=false,reported=false;
   const release=()=>{if(closed)return;closed=true;pending--;wake();};
   return {release,get started(){return started;},spec:{...spec,parent:options.slug,
    onAgentStart:(result:AgentStartResult)=>{if(reported)return;reported=true;if(result.error!==undefined)release();else started=true;spec.onAgentStart?.(result);},
    onAgentClose:()=>{try{spec.onAgentClose?.();}finally{release();}}}};
  });
  const signal=AbortSignal.any([options.signal,options.turnSignal(),...(!kopts?.detach&&kopts?.signal?[kopts.signal]:[])]);
  const harness=options.harness(),teamId=kopts?.kingdomId??'kw-nested-'+randomUUID();
  const published=new Set<string>();
  const completed=(slug:string,report:WorkerTurnReport)=>{
   if(!kopts?.notify||options.signal.aborted||signal.aborted)return;
   published.add(slug);
   runtimeEvents.publish(harness.session.id,'agent_completed',{agentId:slug,status:report.ok?'completed':'failed',summary:report.summary.slice(0,4500),...(report.error?{error:report.error.slice(0,2000)}:{})});
  };
  try{
   const {runKingdomForHost}=await import('./kingdom-run.js');signal.throwIfAborted();
   const result=await runKingdomForHost({harness,castles:leases.map(lease=>lease.spec),kingdomId:teamId,signal,sink:options.sink,
    confirm:options.confirm,ask:options.ask,env:harness.env,retainSessions:'queued',detach:kopts?.detach,
    resume:!!kopts?.kingdomId,resumeSessions:kopts?.resumeSessions,baseBranch:kopts?.baseBranch,
    delegation:context,onWorkerComplete:completed});
   const settle=()=>{
    const team=teamsForSession(harness.session.id).find(team=>team.id===teamId);
    for(const lease of leases)if(!lease.started){
     lease.release();if(!published.has(lease.spec.slug)){const member=team?.members.find(member=>member.slug===lease.spec.slug);completed(lease.spec.slug,{ok:false,summary:'',error:member?.error??'Agente non avviato'});}
    }
   };
   const work=teamsForSession(harness.session.id).find(team=>team.id===teamId)?.work;
   if(work)void work.then(settle,settle);else settle();
   return result;
  }catch(error){for(const lease of leases){lease.release();lease.spec.onAgentStart?.({error:String(error)});}throw error;}
 },{supportsStarted:true,supportsNested:true});
 return {spawn,get pending(){return pending;}};
}
