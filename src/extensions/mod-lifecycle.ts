import { isDeepStrictEqual } from "node:util";
import type { MiddlewareRegistry } from "./middleware.js";
import type { ExtensionContext, ExtensionEvents, EventName } from "./types.js";

export async function modLifecycle(registry: MiddlewareRegistry, event: EventName, payload: ExtensionEvents[EventName], ctx: ExtensionContext): Promise<void> {
  let name: string, input: Record<string, unknown>, result: Record<string, unknown>;
  if (event === "session_start" || event === "session_initialize") {
    name = "session.start";
    const sessionId = ctx.createToolContext?.(new AbortController().signal)?.sessionId;
    input = { cwd: ctx.cwd, surface: ctx.mode === "tui" ? "terminal" : null, isInteractive: ctx.mode === "tui", ...(sessionId ? { sessionId } : {}) };
    result = { cwd: ctx.cwd };
  } else if (event === "session_shutdown") {
    name = "session.end";
    const tool = ctx.createToolContext?.(new AbortController().signal), sessionId = tool?.sessionId;
    if (!sessionId) return;
    const shutdown = payload as ExtensionEvents["session_shutdown"];
    input = { reason: shutdown.reason ?? (ctx.mode === "tui" ? "prompt_input_exit" : "other"), sessionId, resume: { id: sessionId } };
    result = { sessionId };
  } else if (event === "mod_turn") {
    const turn = payload as ExtensionEvents["mod_turn"];
    name = turn.event; input = turn.input; result = turn.result;
  } else return;
  if (!registry.has(name)) return;
  try {
    const output = await registry.dispatch(name, input, async value => {
      if (!isDeepStrictEqual(input, value)) throw new Error("I dati del lifecycle sono immutabili");
      return result;
    }, { signal: new AbortController().signal, origin: { plugin: "engine", tier: "core" } });
    if (name === "turn.complete" && output && typeof output === "object" && "text" in output && typeof output.text === "string" && output.text !== input.answer) ctx.ui.notify(output.text);
  } catch (error) {
    ctx.ui.notify(`Mod ${name}: ${String(error instanceof Error ? error.message : error)}`, "warn");
  }
}
