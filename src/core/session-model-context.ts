import type {Session} from './session.js';
import type {PiConfig} from './config.js';
import type {ToolContext,CompletionRequest,Message,ModelRequestSnapshot} from './types.js';
import {persistSessionModelFrame,restoreSessionModelFrame,type SessionModelFrame} from './session-model-store.js';
type Context=NonNullable<ToolContext['modelContext']>;
type ConfigKey=Pick<PiConfig,'system'|'model'>;
export const MODEL_FRAME_INTERVAL_MS=60_000;
interface Written {readonly at:number;readonly waiting?:SessionModelFrame}
const written=new WeakMap<Session,Written>();
const frames=new WeakMap<Session,SessionModelFrame>(),restored=new WeakSet<Session>();
export function saveSessionModelContext(session:Session,config:PiConfig,context:Context,request?:CompletionRequest,owner:ConfigKey=config,now?:number):void{
 const compiled=request?{request:captureModelRequest(request),history:session.history()}:undefined;
 const frame={runtime:{system:config.system,model:config.model},owner:{system:owner.system,model:owner.model},context:{...context,...(compiled?{compiled}:{})}};
 frames.set(session,frame);restored.add(session);if(compiled)storeFrame(session,frame,now);
}
function storeFrame(session:Session,frame:SessionModelFrame,now?:number):void{
 const last=written.get(session);
 if(now!==undefined&&last&&now-last.at<MODEL_FRAME_INTERVAL_MS){written.set(session,{at:last.at,waiting:frame});return;}
 persistSessionModelFrame(session,frame);written.set(session,{at:now??Date.now()});
}
export function flushSessionModelContext(session:Session):void{
 const last=written.get(session);if(!last?.waiting)return;
 persistSessionModelFrame(session,last.waiting);written.set(session,{at:Date.now()});
}
const messageCopies=new WeakMap<Message,Message>();
function copyMessage(message:Message):Message{
 const known=messageCopies.get(message);if(known)return known;
 const copy=structuredClone(message);messageCopies.set(message,copy);return copy;
}
export function captureModelRequest(request:CompletionRequest):ModelRequestSnapshot{
 const {model,system,turnContext,messages,tools,maxTokens,contextWindow,effort,serviceTier,sessionId,cacheBlocks}=request;
 const copy=structuredClone({model,system,messages:[] as readonly Message[],tools,maxTokens,...(turnContext!==undefined?{turnContext}:{}),
  ...(contextWindow!==undefined?{contextWindow}:{}),...(effort!==undefined?{effort}:{}),...(serviceTier?{serviceTier}:{}),
  ...(sessionId?{sessionId}:{}),...(cacheBlocks?{cacheBlocks}:{})});
 return {...copy,messages:messages.map(copyMessage)};
}
export function sessionModelContext(session:Session,config:PiConfig):Context{
 if(!frames.has(session)&&!restored.has(session)){restored.add(session);const frame=restoreSessionModelFrame(session);if(frame)frames.set(session,frame);}
 const frame=frames.get(session),matches=(key:ConfigKey)=>key.system===config.system&&(key.model===config.model||frame?.context.model===config.model);
 const current=frame&&(matches(frame.runtime)||matches(frame.owner))?frame.context:undefined;
 return {model:current?.model??config.model,system:current?.system??config.system,...(current?.turnContext?{turnContext:current.turnContext}:{}),...(current?.compiled?{compiled:current.compiled}:{}),sources:current?.sources??config.contextSources,messages:session.history(),window:config.contextWindow,compaction:config.compaction};
}
