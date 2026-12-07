import type {AgentStartResult,SpawnAgentSpec} from './types.js';
export function agentStart(signal:AbortSignal,agentId:string){
 let settle:(value:AgentStartResult)=>void=()=>{},settled=false;
 const promise=new Promise<AgentStartResult>(resolve=>{settle=resolve;});
 const finish=(value:AgentStartResult)=>{if(settled)return;
  const string=(v:unknown)=>typeof v==='string'&&v.length>0&&v.length<=4096&&!/[\x00-\x1f]/.test(v);
  if(!value||typeof value!=='object'||('error'in value?typeof value.error!=='string':!string(value.model)||!string(value.sessionId)||value.agentId!==agentId))value={error:'Conferma di avvio agente non valida'};
  settled=true;signal.removeEventListener('abort',abort);settle(value);};
 const abort=()=>finish({error:'Avvio agente annullato o scaduto'});
 if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true});
 return {promise,finish,close:()=>signal.removeEventListener('abort',abort)};
}

export function trackAgentStart<T extends SpawnAgentSpec>(spec:T):T{
 if(!spec.onAgentStart)return spec;let sent=false;
 return {...spec,onAgentStart:(result:AgentStartResult)=>{if(sent)return;sent=true;spec.onAgentStart!(result);}};
}
