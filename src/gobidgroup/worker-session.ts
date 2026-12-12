import {runtimeEvents} from "../core/runtime-events.js";
import { compactNow, runTurn, type AgentDeps } from "../core/agent.js";
import type { AgentEvent } from "../core/types.js";
import { createWorkerInbox, kingdomLive } from "./kingdom-live.js";

export function createWorkerSession(opts: {
  kingdomId: string; slug: string; sessionId: string; goal: string;
  parentSignal: AbortSignal; controller: AbortController; retain: boolean | "queued";
  commands?: import("./worker-command-client.js").WorkerCommandClient;
  parentSessionId?: string;
  appendContext?: (signal:AbortSignal)=>import("../core/types.js").ToolContext;
  onClose?: () => void;
  pendingWork?:()=>boolean;
  onTurnFinished?:()=>void;
  onController?: (controller: AbortController) => void;
  binding: ReturnType<typeof createWorkerInbox>; deps: AgentDeps;
  sink: (event: AgentEvent) => void;
}): { readonly signal: AbortSignal; finish: () => void } {
  const { kingdomId, slug, parentSignal, binding, deps, sink } = opts;
  let controller = opts.controller;
  let running = true;
  let closed = false;
  const lifecycle = (state: "spawned" | "idle" | "despawned"): void => sink({
    type: "kingdom", phase: "session", kingdomId, slug, sessionId: opts.sessionId,
    state, goal: opts.goal, at: Date.now(),
  });
  const close = (): void => {
    if (closed) return;
    closed = true;
    parentSignal.removeEventListener("abort", abortFromParent);
    controller.abort();
    unsubscribeRuntime();
    runtimeEvents.discard(opts.sessionId,()=>true);
    binding.dispose();
    opts.onClose?.();
    deps.fileCoordination?.hub.clearActor(deps.fileCoordination.actor.id);
    lifecycle("despawned");
  };
  const abortFromParent = (): void => { controller.abort(parentSignal.reason); kingdomLive.release(kingdomId, slug); };
  const finish = (): void => {
    running = false;
    opts.onTurnFinished?.();
    deps.fileCoordination?.hub.clearActor(deps.fileCoordination.actor.id);
    if (closed) return;
    if (controller.signal.aborted) opts.commands?.queue.cancelPending(new Error("Worker arrestato prima del comando"));
    if (!controller.signal.aborted && !parentSignal.aborted && opts.commands?.queue.pending) { wake(); return; }
    const queued = (binding.inbox.queued ?? binding.inbox.pending) + (binding.inbox.pendingCompactions ?? 0) + (runtimeEvents.has(opts.sessionId)?1:0);
    const pending=opts.pendingWork?.()??false;
    if ((!opts.retain&&!pending) || parentSignal.aborted || (opts.retain === "queued" && ((!queued&&!pending) || controller.signal.aborted))) {
      kingdomLive.release(kingdomId, slug);
      return;
    }
    kingdomLive.setActive(kingdomId, slug, false);
    lifecycle("idle");
    if (!controller.signal.aborted) wake();
    if (!running && !closed) deps.session?.release?.();
  };
  const wake = (): void => {
    if (closed || running || parentSignal.aborted) return;
    if (!(binding.inbox.pending || binding.inbox.pendingCompactions || opts.commands?.queue.pending || runtimeEvents.has(opts.sessionId))) {
      if ((opts.retain === "queued"||!opts.retain) && !(opts.pendingWork?.()) && !(binding.inbox.queued ?? binding.inbox.pending)) kingdomLive.release(kingdomId, slug);
      return;
    }
    running = true;
    controller = new AbortController();
    opts.onController?.(controller);
    kingdomLive.setActive(kingdomId, slug, true);
    lifecycle("spawned");
    void (async () => {
      await opts.commands?.drain(controller.signal);
      for (const request of binding.inbox.drainCompactions?.() ?? []) {
        try {
          const compacted = await compactNow(deps, controller.signal, sink, request.instructions, [], "manual");
          sink({ type: "status", category: "context", label: compacted
            ? "Contesto compattato nella stessa sessione."
            : "Nessuna compattazione necessaria; contesto conservato." });
        } catch (err) {
          sink({ type: "status", category: "context", label: `Compattazione non riuscita: ${(err as Error).message}; contesto conservato.` });
        }
      }
      if (controller.signal.aborted || closed) return;
      const message = binding.take();
      if (message) await runTurn({ ...deps, inputMessage: message }, message.parts, sink, controller.signal);
      else if(runtimeEvents.has(opts.sessionId))await runTurn({...deps,runtimeEventOnly:true},"",sink,controller.signal);
    })().catch(err => {
      sink({ type: "error", message: (err as Error).message });
    }).finally(finish);
  };
  const unsubscribeRuntime=runtimeEvents.subscribe(event=>{if(event.sessionId===opts.sessionId&&!closed&&!controller.signal.aborted)wake();});
  opts.commands?.bindWake(() => { if (!controller.signal.aborted) wake(); });
  kingdomLive.register(kingdomId, slug, binding.inbox, Date.now(), {
    parentSessionId:opts.parentSessionId,appendContext:opts.appendContext,pendingWork:opts.pendingWork,
    stop: () => {controller.abort();if(!running)kingdomLive.release(kingdomId,slug);}, wake, bindInbox: binding.bind, close,
    contextSource: { config: deps.config, env: deps.env, session: deps.session, tools: deps.tools },
  });
  if (parentSignal.aborted) abortFromParent();
  else parentSignal.addEventListener("abort", abortFromParent, { once: true });
  return { get signal() { return controller.signal; }, finish };
}
