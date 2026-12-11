import { randomUUID } from "node:crypto";
import type { Tool } from "../core/types.js";
import { modProcessRun } from "./mod-process.js";
import { startProcessStream, type ProcessControls, type ProcessStream } from "./mod-process-stream.js";

export interface ChildHandle { readonly stream: ProcessStream; readonly controls: ProcessControls }
const opened = new Map<string, { session: string; child: ChildHandle; timer: ReturnType<typeof setTimeout> }>();

export function takeChild(ticket: string, session: string): ChildHandle {
  const entry = opened.get(ticket);
  if (!entry || entry.session !== session) throw new Error("Processo figlio estraneo o scaduto");
  opened.delete(ticket); clearTimeout(entry.timer);
  return entry.child;
}

export const modProcessOpen: Tool = { ...modProcessRun, name: "process_open", _meta: { ui: { visibility: ["app"] } },
  description: "Avvia argv con stdin aperto e output letto a pezzi dal chiamante.",
  handler: async (input, ctx) => {
    if (!ctx.sessionId) throw new Error("Processo figlio senza sessione");
    if (opened.size >= 64) throw new Error("Troppi processi figli non acquisiti");
    let controls: ProcessControls | undefined;
    const stream = await startProcessStream(input, ctx, value => { controls = value; });
    if (!controls) { await stream.return({ code: null, signal: "SIGTERM" }).catch(() => {}); throw new Error("Controlli del processo non disponibili"); }
    const ticket = randomUUID();
    const close = () => { const entry = opened.get(ticket); if (!entry) return; opened.delete(ticket); clearTimeout(entry.timer); void stream.return({ code: null, signal: "SIGTERM" }).catch(() => {}); };
    const timer = setTimeout(close, 5000); timer.unref?.();
    opened.set(ticket, { session: ctx.sessionId, child: { stream, controls }, timer });
    ctx.signal.addEventListener("abort", close, { once: true });
    return JSON.stringify({ ticket });
  } };
