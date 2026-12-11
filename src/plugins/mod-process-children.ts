import { randomUUID } from "node:crypto";
import type { ChildHandle } from "../tools/mod-process-children.js";

type Data = Record<string, unknown>;
const SIGNALS = ["SIGTERM", "SIGKILL", "SIGINT", "SIGHUP", "SIGQUIT", "SIGUSR1", "SIGUSR2", "SIGSTOP", "SIGCONT", "SIGWINCH"] as const;
const MAX_CHILDREN = 16;

export function createModProcessChildren(open: (request: Data) => Promise<ChildHandle>, lifetime: AbortSignal) {
  const children = new Map<string, { child: ChildHandle; exited: boolean }>();
  const take = (args: Data) => {
    const token = typeof args?.token === "string" ? args.token : "";
    const entry = children.get(token);
    if (!entry) throw new Error("Processo figlio sconosciuto o chiuso");
    return entry;
  };
  const closeAll = () => { for (const entry of children.values()) void entry.child.stream.return({ code: null, signal: "SIGTERM" }).catch(() => {}); children.clear(); };
  lifetime.addEventListener("abort", closeAll, { once: true });
  return {
    open: async (request: Data) => {
      lifetime.throwIfAborted();
      if (!request || typeof request !== "object" || Object.keys(request).some(key => !["argv", "cwd", "env", "timeoutMs"].includes(key))) throw new Error("Richiesta process.open non valida");
      if (children.size >= MAX_CHILDREN) throw new Error("Massimo " + MAX_CHILDREN + " processi figli per mod");
      const child = await open(request), token = randomUUID();
      children.set(token, { child, exited: false });
      return { token };
    },
    send: async (args: Data) => {
      const entry = take(args);
      if (typeof args.text === "string") await entry.child.controls.write(Buffer.from(args.text, "utf8"));
      else if (typeof args.base64 === "string") await entry.child.controls.write(Buffer.from(args.base64, "base64"));
      else throw new Error("process.send richiede text o base64");
    },
    end: async (args: Data) => { take(args).child.controls.end(); },
    read: async (args: Data) => {
      const entry = take(args);
      if (args.as !== undefined && args.as !== "text" && args.as !== "bytes") throw new Error("process.read: as non valido");
      if (entry.exited) throw new Error("Processo figlio gia' terminato");
      const step = await entry.child.stream.next();
      if (step.done) { entry.exited = true; return { exit: step.value }; }
      return args.as === "bytes" ? { stream: step.value.stream, base64: Buffer.from(step.value.text, "utf8").toString("base64") } : { ...step.value };
    },
    signal: async (args: Data) => {
      const entry = take(args);
      if (!SIGNALS.includes(args.signal as typeof SIGNALS[number])) throw new Error("Segnale non consentito");
      if (args.to !== undefined && args.to !== "child" && args.to !== "group") throw new Error("process.signal: to non valido");
      entry.child.controls.signal(args.signal as NodeJS.Signals, args.to === "group" ? "group" : "child");
    },
    close: async (args: Data) => {
      const entry = take(args);
      children.delete(String(args.token));
      await entry.child.stream.return({ code: null, signal: "SIGTERM" }).catch(() => {});
    },
  };
}
