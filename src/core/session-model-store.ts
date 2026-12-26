import {closeSync,fsyncSync,lstatSync,openSync,readSync,renameSync,unlinkSync,writeFileSync,fstatSync,constants} from 'node:fs';
import {nativeContentDigest} from './native-content-digest.js';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {prepareSessionFile,type Session} from './session.js';
import {ensureSessionDataDir,sessionDataDir} from './session-log.js';
import {storageHealth} from './storage-health.js';
import type {PiConfig} from './config.js';
import type {ToolContext,Message,ModelRequestSnapshot} from './types.js';
import {isLooseRecord} from './values.js';
type Context=NonNullable<ToolContext['modelContext']>;
type Key=Pick<PiConfig,'model'|'system'>;
export interface SessionModelFrame {runtime:Key;owner:Key;context:Context}
export const MODEL_FRAME_MAX_BYTES=64*1024*1024;
export const MODEL_FRAME_FILE='model-request.json';
const text=(value:unknown):value is string=>typeof value==='string';
const fail=(code:string)=>Object.assign(Error('Checkpoint del modello non valido'),{code});
const target=(session:Session)=>({directory:session.directory,sessionId:session.id,kind:'model-context' as const});
function snapshotPath(session:Session,create:boolean):string{
 if(create){prepareSessionFile(session.directory,session.id);ensureSessionDataDir(session.directory,session.id);}
 const dir=sessionDataDir(session.directory,session.id),info=lstatSync(dir);
 if(info.isSymbolicLink()||!info.isDirectory())throw fail('EACCES');
 return join(dir,MODEL_FRAME_FILE);
}
function part(value:unknown):boolean{
 if(!isLooseRecord(value))return false;
 switch(value.type){
  case 'text':return text(value.text);
  case 'tool_call':return text(value.id)&&text(value.name)&&isLooseRecord(value.input);
  case 'tool_result':return text(value.callId)&&text(value.output)&&typeof value.isError==='boolean'
   &&(value.media===undefined||Array.isArray(value.media)&&value.media.every(row=>isLooseRecord(row)&&row.type==='image'&&part(row)));
  case 'image':return text(value.data)&&text(value.mime);
  case 'attachment':return ['audio','document'].includes(value.kind)&&text(value.data)&&text(value.mime);
  default:return false;
 }
}
function isMessage(value:unknown):value is Message{
 return isLooseRecord(value)&&['user','assistant','system','tool'].includes(value.role)&&Array.isArray(value.content)&&value.content.every(part)
  &&(value.modelContent===undefined||Array.isArray(value.modelContent)&&value.modelContent.every(part));
}
function isRequestSnapshot(value:unknown):value is ModelRequestSnapshot{
 if(!isLooseRecord(value)||Object.keys(value).some(key=>!['model','system','turnContext','messages','tools','maxTokens','contextWindow','effort','serviceTier','sessionId','cacheBlocks'].includes(key))
  ||!text(value.model)||!text(value.system)||!Number.isInteger(value.maxTokens)||value.maxTokens<0
  ||!Array.isArray(value.messages)||value.messages.length>50000||!value.messages.every(isMessage)
  ||!Array.isArray(value.tools)||value.tools.length>4096||!value.tools.every(tool=>isLooseRecord(tool)&&text(tool.name)&&text(tool.description)&&isLooseRecord(tool.inputSchema??tool.schema)))return false;
 if(value.turnContext!==undefined&&!text(value.turnContext)||value.effort!==undefined&&!text(value.effort)
  ||value.contextWindow!==undefined&&(!Number.isInteger(value.contextWindow)||value.contextWindow<0)
  ||value.serviceTier!==undefined&&value.serviceTier!=='priority'||value.sessionId!==undefined&&!text(value.sessionId))return false;
 if(value.cacheBlocks!==undefined){
  const blocks=value.cacheBlocks;
  if(!isLooseRecord(blocks)||!Array.isArray(blocks.system)||!Array.isArray(blocks.prompt)||blocks.system.length+blocks.prompt.length>512
   ||![...blocks.system,...blocks.prompt].every(block=>isLooseRecord(block)&&text(block.text)&&(block.cache===undefined||typeof block.cache==='boolean')))return false;
 }
 return true;
}
function sources(value:unknown):boolean{
 return value===undefined||isLooseRecord(value)&&Array.isArray(value.memoryFiles)&&Array.isArray(value.agents)
  &&value.memoryFiles.every(row=>isLooseRecord(row)&&text(row.path)&&text(row.text)&&text(row.type))
  &&value.agents.every(row=>isLooseRecord(row)&&text(row.agentType)&&text(row.source)&&text(row.text));
}
function isKey(value:unknown):value is Key{return isLooseRecord(value)&&text(value.model)&&text(value.system);}

export function persistSessionModelFrame(session:Session,frame:SessionModelFrame):boolean{
 const compiled=frame.context.compiled;
 if(!compiled||compiled.request.sessionId!==session.id)return false;
 try{
  const payload={version:1,sessionId:session.id,runtime:frame.runtime,owner:frame.owner,model:frame.context.model,
   request:compiled.request,history:{count:compiled.history.length,digest:nativeContentDigest(compiled.history)},...(frame.context.sources?{sources:frame.context.sources}:{})};
  const serialized=JSON.stringify(payload),checksum=createHash('sha256').update(serialized).digest('hex');
  const data='{"checksum":'+JSON.stringify(checksum)+',"payload":'+serialized+'}';
  if(Buffer.byteLength(data)>MODEL_FRAME_MAX_BYTES)throw fail('EFBIG');
  storageHealth.write(target(session),()=>{
   const file=snapshotPath(session,true),temporary=file+'.'+randomUUID()+'.tmp';let fd:number|undefined;
   try{
    fd=openSync(temporary,'wx',0o600);writeFileSync(fd,data,'utf8');fsyncSync(fd);closeSync(fd);fd=undefined;renameSync(temporary,file);
   }finally{if(fd!==undefined)closeSync(fd);try{unlinkSync(temporary);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}}
  });return true;
 }catch(error){storageHealth.failure(target(session),error);return false;}
}

export function restoreSessionModelFrame(session:Session):SessionModelFrame|undefined{
 try{
  const file=snapshotPath(session,false);let fd:number|undefined,value:unknown;
  try{
   const lexical=lstatSync(file);if(lexical.isSymbolicLink()||!lexical.isFile())throw fail('EACCES');
   fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
   const info=fstatSync(fd);if(info.dev!==lexical.dev||info.ino!==lexical.ino)throw fail('EACCES');
   if(!info.isFile()||info.size>MODEL_FRAME_MAX_BYTES)throw fail('EFBIG');
   const bytes=Buffer.alloc(info.size+1);let used=0;
   while(used<bytes.length){const count=readSync(fd,bytes,used,Math.min(65536,bytes.length-used),null);if(!count)break;used+=count;}
   const after=fstatSync(fd);if(used!==info.size||info.size!==after.size||info.mtimeMs!==after.mtimeMs)throw fail('EBADMSG');
   value=JSON.parse(bytes.subarray(0,used).toString('utf8'));
  }finally{if(fd!==undefined)closeSync(fd);}
  if(!isLooseRecord(value)||!isLooseRecord(value.payload)||typeof value.checksum!=='string'||value.checksum!==nativeContentDigest(value.payload))throw fail('EBADMSG');
  const payload=value.payload;
  if(payload.version!==1||payload.sessionId!==session.id||!isKey(payload.runtime)||!isKey(payload.owner)||!text(payload.model)
   ||!isRequestSnapshot(payload.request)||payload.request.sessionId!==session.id||!sources(payload.sources)||!isLooseRecord(payload.history)
   ||!Number.isInteger(payload.history.count)||payload.history.count<0||typeof payload.history.digest!=='string')throw fail('EBADMSG');
  const history=session.history().slice(0,payload.history.count);
  if(history.length!==payload.history.count||nativeContentDigest(history)!==payload.history.digest)return;
  return {runtime:payload.runtime,owner:payload.owner,context:{model:payload.model,system:payload.request.system,
   ...(payload.request.turnContext!==undefined?{turnContext:payload.request.turnContext}:{}),...(payload.sources?{sources:payload.sources}:{}),
   messages:session.history(),compiled:{request:payload.request,history:structuredClone(history)}}};
 }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')storageHealth.failure(target(session),error);return;}
}
