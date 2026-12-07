import type { Message,ToolContext,CompletionRequest } from "./types.js";
import {isDeepStrictEqual} from 'node:util';

export function modelForkMessages(messages: readonly Message[]): readonly Message[] {
  const open = new Set<string>(); let complete = 0;
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]!;
    for (const part of message.modelContent??message.content) {
      if (part.type === "tool_call") {
        if (message.role !== "assistant" || open.has(part.id)) throw new Error("Cronologia fork con chiamate tool non valide");
        open.add(part.id);
      } else if (part.type === "tool_result") {
        if (!open.delete(part.callId)) throw new Error("Cronologia fork con risultato tool senza chiamata");
      }
    }
    if (!open.size) complete = index + 1;
  }
  return structuredClone(messages.slice(0, complete).map(message=>message.modelContent?{...message,content:message.modelContent}:message));
}
export function compiledForkMessages(context:NonNullable<ToolContext['modelContext']>):readonly Message[]{
 const compiled=context.compiled;if(!compiled)return modelForkMessages(context.messages);
 if(!isDeepStrictEqual(context.messages.slice(0,compiled.history.length),compiled.history))throw Error('Cronologia del fork cambiata rispetto alla richiesta compilata');
 const prefix=modelForkMessages(compiled.request.messages);
 if(prefix.length!==compiled.request.messages.length)throw Error('Prefisso compilato del fork con tool incompleti');
 return modelForkMessages([...prefix,...context.messages.slice(compiled.history.length)]);
}
export function forkRequestParts(req:CompletionRequest):{prefix:CompletionRequest;suffix:CompletionRequest}|undefined{
 const source=req.forkPrefix;if(!source)return;
 const prefix=modelForkMessages(source.messages);
 if(req.toolChoice!=='none'||!isDeepStrictEqual(req.tools,source.tools)||req.system!==source.system
  ||req.turnContext!==source.turnContext||prefix.length!==source.messages.length
  ||!isDeepStrictEqual(req.messages.slice(0,prefix.length),prefix))throw Error('Prefisso del fork non valido o non in sola lettura');
 return {prefix:{...req,...source,forkPrefix:undefined},suffix:{...req,system:'',turnContext:undefined,cacheBlocks:undefined,forkPrefix:undefined,messages:req.messages.slice(prefix.length)}};
}
