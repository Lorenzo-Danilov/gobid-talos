import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Message, Tool } from "../core/types.js";
import { promptMessage } from "../core/prompt-origin.js";
import { redactToolResult } from "../core/secrets.js";
import { hookToolContext } from "../hooks/tool-context.js";

type Data = Record<string, unknown>;
function content(value: unknown): { type: "text"; text: string }[] {
  if (!Array.isArray(value) || !value.length || value.length > 128) throw new Error("session.append richiede blocchi di testo");
  let bytes = 0;
  return Array.from(value).map(block => {
    if (!block || typeof block !== "object" || Array.isArray(block) || Object.keys(block).some(key => !["type", "text"].includes(key))
      || block.type !== "text" || typeof block.text !== "string" || !block.text.trim() || block.text.includes("\0")) throw new Error("Blocco session.append non valido");
    bytes += Buffer.byteLength(block.text); if (bytes > 256000) throw new Error("Nota session.append troppo grande");
    return { type: "text", text: block.text };
  });
}
function appendedMessage(value: unknown): Data {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Messaggio session.append non valido");
  const row = value as Data;
  if (!["user","system"].includes(String(row.type)) || Object.keys(row).some(key => !["type", "content"].includes(key))) throw new Error("session.append supporta note user e avvisi system testuali");
  const blocks=content(row.content);if(row.type === "system" && blocks.length!==1)throw new Error("Un avviso richiede un solo blocco di testo");
  return row.type === "system" ? {type:"system",name:"plugin_notice",content:blocks} : { type: "user", role: "user", isMeta: true, content: blocks };
}
function nativeMessage(row: Message) { return row.notice ? {type:"system",name:row.notice.subtype,content:row.content} : { type: "user", role: "user", isMeta: true, content: row.content }; }

export const modSessionAppend: Tool = {
  name: "session_append", execution: "serial", _meta: { ui: { visibility: ["app"] } },
  description: "Salva una nota per il modello o un avviso escluso dal modello, nella conversazione corrente o di un subagent vivo autorizzato.",
  schema: { type: "object", properties: { message: { type: "object" },agentId:{type:"string"} }, required: ["message"], additionalProperties: false },
  async handler(input, ctx) {
    if (Object.keys(input).some(key => !["message","agentId"].includes(key))) throw new Error("Opzioni session.append non supportate");
    const row = appendedMessage(input.message), registry = ctx.tools?.middleware, owner = registry?.currentOrigin();
    if (!owner || owner.tier === "core" || !/^[\w.:-]{1,128}$/.test(owner.plugin)) throw new Error("session.append richiede un plugin chiamante");
    if(input.agentId!==undefined&&(typeof input.agentId!=="string"||!input.agentId.trim()||input.agentId.length>200))throw new Error("agentId non valido");
    const target=input.agentId===undefined?ctx:ctx.resolveSessionAppendTarget?.(input.agentId as string,ctx.signal);
    if(!target?.sessionId)throw new Error("Subagent non attivo, ambiguo o fuori dalla conversazione autorizzata");
    const append = target.appendSessionNote;
    if (!target.sessionId || !append) throw new Error("Scrittura note non disponibile nella conversazione corrente");
    const origin = { kind: "plugin" as const, name: owner.plugin }, uuid = randomUUID();
    const initial: Data = { message: row, door: "note", origin, uuid, ...(input.agentId!==undefined ? {agentId:input.agentId} : ctx.kingdom?.self ? { agentId: ctx.kingdom.self } : {}) };
    let committed: { message: Data; uuid: string } | undefined, pending: Promise<unknown> | undefined, submitted: Data | undefined;
    const validate = (value: unknown) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Risultato session.append non valido");
      const result = value as Data;
      if (typeof result.deny === "string" && result.deny.length <= 16000) return;
      if (!committed || !isDeepStrictEqual(result, committed)) throw new Error("Risultato session.append diverso dalla nota salvata");
    };
    const core = (final: Data, signal: AbortSignal): Promise<unknown> => {
      for (const key of ["door", "origin", "uuid", "agentId"]) if (final[key]!==undefined&&!isDeepStrictEqual(final[key], initial[key])) throw new Error("Identità session.append immutabile");
      if (Object.keys(final).some(key => !Object.hasOwn(initial, key))) throw new Error("Campo session.append non supportato");
      const finalRow = final.message as Data;
      if(!finalRow||Object.keys(finalRow).some(key=>!["type","name","role","isMeta","content"].includes(key))||["type","name","role","isMeta"].some(key=>finalRow[key]!==undefined&&!isDeepStrictEqual(finalRow[key],row[key])))throw new Error("Ruolo session.append immutabile");
      const blocks = content(finalRow.content);if(row.type === "system" && blocks.length!==1)throw new Error("Un avviso richiede un solo blocco di testo");
      const canonicalFinal={...initial,...final,message:{...row,...finalRow}};
      if (pending) {
        if (!isDeepStrictEqual(canonicalFinal, submitted)) throw new Error("Nota session.append cambiata dopo la continuazione");
        return pending;
      }
      submitted = structuredClone(canonicalFinal);
      pending = (async () => {
        const call = { type: "tool_call" as const, id: "plugin-note", name: "session_append", input: { message: { type: row.type, content: blocks },...(input.agentId!==undefined?{agentId:input.agentId}:{}) } };
        const check = () => {
          signal.throwIfAborted();target.signal.throwIfAborted();
          if(input.agentId!==undefined){const live=ctx.resolveSessionAppendTarget?.(input.agentId as string,signal);if(live?.sessionId!==target.sessionId)throw new Error("Il subagent destinatario è cambiato");}
          if(target!==ctx){(target.guardNestedToolCall??target.guardToolCall)?.(call);
          if(target.permissionDecision?.(call)==="deny")throw new Error("Nota negata dalle regole del destinatario");}
          hookToolContext.getStore()?.revalidatePermissionCall?.();
          (ctx.guardNestedToolCall ?? ctx.guardToolCall)?.(call);
          if (ctx.permissionDecision?.(call) === "deny") throw new Error("Nota negata dalle regole correnti");
        };
        check();
        const safe = blocks.map(block => ({ ...block, text: redactToolResult(target, { type: "tool_result", callId: uuid, output: block.text, isError: false }).output }));
        if (!await ctx.confirm("session_append", `Plugin ${owner.plugin}${input.agentId ? " · agente " + input.agentId : ""}\n${safe.map(block => block.text).join("\n")}`, signal)) return { deny: "Nota non autorizzata" };
        check();
        const stored = append(uuid, row.type === "system" ? {role:"system",notice:{subtype:"plugin_notice"},origin,isMeta:true,content:safe} : promptMessage(safe, origin, true));
        if (stored.id !== uuid) throw new Error("ID nota salvata diverso dal previsto");
        committed = { uuid: stored.id, message: nativeMessage(stored.message) };
        return committed;
      })();
      return pending;
    };
    try {
      const result = await hookToolContext.run(target,()=>registry!.dispatch("session.append", initial, core, { signal: AbortSignal.any([ctx.signal,target.signal]), validateResult: validate, reentryPlugin: owner.plugin }));
      const saved=committed as {message:Data;uuid:string}|undefined;
      if(saved){
        if(row.type==="system")await target.publishSessionNotice?.((saved.message.content as {text:string}[]).map(block=>block.text).join("\n"),saved.uuid);
        return JSON.stringify(saved);
      }
      const denied = result as Data | undefined;
      return JSON.stringify({ deny: typeof denied?.deny === "string" ? denied.deny : "La nota non è stata inoltrata" });
    } catch (error) {
      if (committed) throw new Error(`Nota già salvata (${uuid}); errore successivo: ${String(error)}. Verificare prima di ripetere.`);
      throw error;
    }
  },
};
