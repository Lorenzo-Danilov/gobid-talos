import { promptLifecycleEvent } from "./mod-prompt-lifecycle.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";
import type { ContentPart, ToolContext } from "../core/types.js";
import type { PromptOrigin } from "../core/prompt-origin.js";
import { redactToolResult } from "../core/secrets.js";
import { hookToolContext } from "../hooks/tool-context.js";
import type { MiddlewareData, MiddlewareNext, MiddlewareRegistry } from "../extensions/middleware.js";

type Contribution = { readonly plugin: string; readonly text: string };
const contributions = new AsyncLocalStorage<Contribution[]>();
const rewrites = new AsyncLocalStorage<Contribution[]>();
function contexts(value: unknown): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 128 || Array.from(value).some(text => typeof text !== "string" || !text.trim() || text.length > 60000)
    || value.reduce((bytes, text) => bytes + Buffer.byteLength(text), 0) > 256000) throw new Error("Contesto prompt.submit non valido o troppo grande");
  return value;
}

export function promptSubmitContinuation(plugin: string, input: MiddlewareData, next: MiddlewareNext): MiddlewareNext {
  return Object.assign((final: MiddlewareData) => {
    for (const key of ["origin", "wait", "turnId", "attachments"])
      if (!isDeepStrictEqual(final[key], input[key])) throw new Error("Identità o testo prompt.submit immutabile; usare context per le aggiunte");
    if (Object.keys(final).some(key => !["text", "origin", "wait", "turnId", "attachments", "context"].includes(key))) throw new Error("Campo prompt.submit non supportato");
    if(typeof final.text!=="string"||final.text.length>256000||final.text.includes("\0"))throw new Error("Testo prompt.submit non valido");
    const changes=rewrites.getStore(),changeStart=changes?.length??0;
    if(final.text!==input.text)changes?.push({plugin,text:final.text});
    const previous = contexts(input.context), proposed = contexts(final.context);
    if (previous.some((text, index) => proposed[index] !== text) || proposed.length < previous.length) throw new Error("Il contesto di altri plugin è immutabile");
    const added = proposed.slice(previous.length).map(text => ({ plugin, text }));
    const target = contributions.getStore();
    const start = target?.length ?? 0; target?.push(...added);
    return next(final).catch(error => { target?.splice(start, added.length); changes?.splice(changeStart); throw error; });
  }, next);
}

export async function inspectModPrompt(registry: MiddlewareRegistry, parts: readonly ContentPart[], origin: PromptOrigin | undefined,
  signal: AbortSignal, context?: ToolContext, admit?: (text:string, context:readonly Contribution[], changes:readonly Contribution[])=>void|Promise<void>): Promise<{ readonly context: readonly Contribution[]; readonly drop?: string }> {

  const text = parts.flatMap(part => part.type === "text" && !part.attachment ? [part.text] : []).join("\n");
  const attachments = parts.flatMap<{type:string;mediaType?:string;filename?:string}>(part => part.type === "image" ? [{ type: "image", mediaType: part.mime,...(part.filename?{filename:part.filename}:{}) }]
    :part.type === "attachment" ? [{type:part.kind,mediaType:part.mime,...(part.filename?{filename:part.filename}:{})}]
    :part.type === "text" && part.attachment ? [part.attachment] : []);
  const input: MiddlewareData = { text, origin: origin ?? { kind: "composer" }, wait: false, ...(attachments.length ? { attachments } : {}) };
  const collected: Contribution[] = [], changes:Contribution[]=[]; let admission:Promise<MiddlewareData>|undefined, admissionKey:string|undefined; let reached = false, accepted: readonly Contribution[] = [];
  const dispatch = () => rewrites.run(changes,()=>contributions.run(collected, () => registry.dispatch("prompt.submit", input, async (final, activeSignal) => {
    activeSignal.throwIfAborted();
    for (const key of ["origin", "wait", "turnId", "attachments"])
      if (!isDeepStrictEqual(final[key], input[key])) throw new Error("Identità prompt.submit modificata");
    if(typeof final.text!=="string"||final.text.length>256000||final.text.includes("\0")||final.text!==text&&changes.at(-1)?.text!==final.text)throw new Error("Riscrittura prompt.submit priva di provenienza");
    const blocks = contexts(final.context);
    if (!isDeepStrictEqual(blocks, collected.map(row => row.text))) throw new Error("Contesto prompt.submit privo di provenienza");
    const key=JSON.stringify({text:final.text,context:blocks});
    if(admission){if(key!==admissionKey)throw new Error("Il prompt è già entrato; una continuazione non può cambiarlo");return admission;}
    admissionKey=key;
    admission=(async()=>{
    accepted = collected.map(row => ({ ...row, text: context
      ? redactToolResult(context, { type: "tool_result", callId: "prompt-context", output: row.text, isError: false }).output : row.text }));
    const transformed:Contribution[]=[];
    for(const block of accepted){const result=await promptLifecycleEvent(registry,"prompt.attachment",{type:"plugin_context",text:block.text,origin:{kind:"plugin",event:"prompt.submit"}},activeSignal,context);if(result.text!==null)transformed.push({...block,text:String(result.text)});}
    accepted=transformed;
    activeSignal.throwIfAborted();await admit?.(final.text as string,accepted,changes);reached=true;
    return { text:final.text, origin: input.origin, ...(blocks.length ? { context: accepted.map(row => row.text) } : {}) };
    })();
    try{return await admission;}catch(error){if(!reached){admission=undefined;admissionKey=undefined;}throw error;}
  }, { signal, validateResult: result => {
    if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("Risultato prompt.submit non valido");
    const value = result as MiddlewareData;
    if (typeof value.drop === "string") return;
    if (typeof value.text !== "string" || value.origin !== undefined && !isDeepStrictEqual(value.origin, input.origin)) throw new Error("Risultato prompt.submit non valido");
    contexts(value.context);
  } })));
  const result = await (context ? hookToolContext.run(context, dispatch) : dispatch()) as MiddlewareData;
  signal.throwIfAborted();
  if (!reached && typeof result.drop === "string") return { context: [], drop: result.drop };
  return reached ? { context: accepted } : { context: [], drop: "Il prompt non è stato inoltrato dalla mod" };
}
