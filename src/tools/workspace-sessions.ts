import type { Tool } from "../core/types.js";

export const workspaceSessionsTool: Tool = {
  name: "workspace_sessions",
  description: "Rileva altre sessioni Talos attive nella stessa cartella e invia messaggi di coordinamento. "
    + "I messaggi ricevuti entrano automaticamente al prossimo confine sicuro del turno; le sessioni inattive li leggono al prossimo turno.",
  schema: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["list", "send"], description: "default list" },
      to: { type: "string", description: "id esatto del destinatario restituito da list" },
      message: { type: "string", description: "messaggio conciso; massimo 6000 byte" },
    },
  },
  handler: async (input, ctx) => {
    if (ctx.signal.aborted) return { output: "chiamata annullata", isError: true };
    const channel = ctx.workspaceSession;
    if (!channel) return { output: "coordinamento tra sessioni non attivo in questo host", isError: true };
    const action = input["action"] ?? "list";
    if (action === "list") return JSON.stringify({ self: channel.id, peers: channel.peers() });
    if (action !== "send") return { output: "action deve essere list oppure send", isError: true };
    if (typeof input["to"] !== "string" || typeof input["message"] !== "string") {
      return { output: "send richiede to e message come stringhe", isError: true };
    }
    try {
      const message = channel.send(input["to"], input["message"]);
      return JSON.stringify({ id: message.id, to: message.to, status: "queued" });
    } catch (error) {
      return { output: (error as Error).message, isError: true };
    }
  },
};
