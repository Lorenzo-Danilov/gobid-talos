import type {Session} from './session.js';
import type {PiConfig} from './config.js';
import type {ToolContext,CompletionRequest,ModelRequestSnapshot} from './types.js';
import {persistSessionModelFrame,restoreSessionModelFrame,type SessionModelFrame} from './session-model-store.js';
type Context=NonNullable<ToolContext['modelContext']>;
type ConfigKey=Pick<PiConfig,'system'|'model'>;
const frames=new WeakMap<Session,SessionModelFrame>(),restored=new WeakSet<Session>();
export function saveSessionModelContext(session:Session,config:PiConfig,context:Context,request?:CompletionRequest,owner:ConfigKey=config):void{
 const compiled=request?{request:captureModelRequest(request),history:structuredClone(session.history())}:undefined;
 const frame={runtime:{system:config.system,model:config.model},owner:{system:owner.system,model:owner.model},context:{...context,...(compiled?{compiled}:{})}};
 frames.set(session,frame);restored.add(session);if(compiled)persistSessionModelFrame(session,frame);
}
export function captureModelRequest(request:CompletionRequest):ModelRequestSnapshot{
 const {model,system,turnContext,messages,tools,maxTokens,contextWindow,effort,serviceTier,sessionId,cacheBlocks}=request;
 return structuredClone({model,system,messages,tools,maxTokens,...(turnContext!==undefined?{turnContext}:{}),
  ...(contextWindow!==undefined?{contextWindow}:{}),...(effort!==undefined?{effort}:{}),...(serviceTier?{serviceTier}:{}),
  ...(sessionId?{sessionId}:{}),...(cacheBlocks?{cacheBlocks}:{})});
}
export function sessionModelContext(session:Session,config:PiConfig):Context{
 if(!frames.has(session)&&!restored.has(session)){restored.add(session);const frame=restoreSessionModelFrame(session);if(frame)frames.set(session,frame);}
 const frame=frames.get(session),matches=(key:ConfigKey)=>key.system===config.system&&(key.model===config.model||frame?.context.model===config.model);
 const current=frame&&(matches(frame.runtime)||matches(frame.owner))?frame.context:undefined;
 return {model:current?.model??config.model,system:current?.system??config.system,...(current?.turnContext?{turnContext:current.turnContext}:{}),...(current?.compiled?{compiled:current.compiled}:{}),sources:current?.sources??config.contextSources,messages:session.history(),window:config.contextWindow,compaction:config.compaction};
}
