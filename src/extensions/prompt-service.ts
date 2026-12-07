import { ingestPromptAttachments } from "../plugins/mod-prompt-attachments.js";
import { hookToolContext } from "../hooks/tool-context.js";
import type { Tool } from "../core/types.js";
import { redactToolResult } from "../core/secrets.js";
import type { MiddlewareRegistry } from "./middleware.js";
import type { CommandQueue } from "./command-queue.js";
import type { CommandRunner } from "./command-service.js";

export function promptSubmitTool(queue: CommandQueue, middleware: MiddlewareRegistry, runner: () => CommandRunner | undefined): Tool {
  return { name: "prompt_submit", description: "Accoda una richiesta attribuita al plugin nella conversazione corrente.", execution: "serial",
    schema: { type: "object", properties: { text: { type: "string" }, attachments: { type: "array", maxItems: 16, items: {type:"object"} } }, required: ["text"], additionalProperties: false },
    handler: async (input, ctx) => {
      if (ctx.dependsOnTurn) throw new Error("prompt.submit non può attendere dal turno da cui dipende");
      if (Object.keys(input).some(key => !["text","attachments"].includes(key)) || typeof input.text !== "string" || !input.text.trim() && !(Array.isArray(input.attachments)&&input.attachments.length) || input.text.length > 256000 || input.text.includes("\0")) throw new Error("Richiesta prompt non valida: sono supportati text e attachments");
      if(input.attachments!==undefined&&(!Array.isArray(input.attachments)||input.attachments.length>16))throw new Error("Richiesta allegati non valida");
      const client = ctx.commandClient, currentRunner = () => client ? ctx.commandClient === client ? client.runner : undefined : runner();
      const targetQueue = client?.queue ?? queue;
      if (targetQueue.ownsCurrent) throw new Error("prompt.submit non può attendere la propria coda attiva");
      const host = currentRunner(), submit = host?.submit;
      if (!host || !submit) throw new Error("Il client non supporta i prompt accodati");
      const sessionId = ctx.sessionId, origin = { kind: "plugin" as const, name: middleware.currentOrigin().plugin };
      const text = redactToolResult(ctx, { type: "tool_result", callId: "plugin-prompt", output: input.text, isError: false }).output;
      const signal = ctx.retainedSignal ?? ctx.signal;
      const check = () => {
        signal.throwIfAborted();
        if (host.ready?.() === false || !sessionId || currentRunner() !== host || host.sessionId() !== sessionId) throw new Error("La conversazione del prompt è cambiata");
        const call = { type: "tool_call" as const, id: "queued-prompt", name: "prompt_submit", input: { text } };
        (ctx.guardNestedToolCall ?? ctx.guardToolCall)?.(call);
        if (ctx.permissionDecision?.(call) === "deny") throw new Error("Prompt negato dalle regole correnti");
      };
      check();
      let accept!: (value: string) => void, reject!: (reason: unknown) => void, admitted = false;
      const admission = new Promise<string>((resolve, fail) => { accept = resolve; reject = fail; });
      const work = targetQueue.enqueue(async currentSignal => hookToolContext.run({ ...(ctx.extensionContextFactory?.(currentSignal) ?? { ...ctx, signal: currentSignal }), commandClient: client ?? { queue: targetQueue, runner: host } }, async () => {
        check(); currentSignal.throwIfAborted();
        if (!await ctx.confirm("prompt_submit", text || `${Array.isArray(input.attachments)?input.attachments.length:0} allegati`, currentSignal)) throw new Error("Prompt non autorizzato");
        check(); currentSignal.throwIfAborted();
        const attachments=await ingestPromptAttachments(input.attachments,{...ctx,signal:currentSignal});check();currentSignal.throwIfAborted();
        await submit(attachments.length?[...(text?[{type:"text" as const,text}]:[]),...attachments]:text, origin, currentSignal, actual => { currentSignal.throwIfAborted(); admitted = true; accept(JSON.stringify({ text: actual, origin })); });
        if (!admitted) throw new Error("Il prompt non è entrato nella conversazione");
      }), signal);
      void work.catch(error => { if (!admitted) reject(error); });
      return admission;
    } };
}
