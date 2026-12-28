import { bindCommandHook } from "../hooks/bind.js";
import { hookOutcome } from "../hooks/output.js";
import { HOOK_EVENTS, normalizeHookSpec } from "../hooks/spec.js";
import type { EventOutcome, ExtensionApi } from "../extensions/types.js";

type Data = Record<string, unknown>;
const PREFIX = "classic.";
export const MOD_CLASSIC_HOOKS: readonly string[] = HOOK_EVENTS.filter(event => !["WorktreeCreate", "WorktreeRemove"].includes(event)).map(event => PREFIX + event);

export interface ClassicBinding {
  readonly event: string; readonly root: string; readonly data: string; readonly source: string;
  readonly signal: AbortSignal; readonly context: () => Data;
  readonly run: (event: Data, signal: AbortSignal) => Promise<unknown>;
}

function classicOutput(result: unknown, event: string): Data {
  if (result === undefined || result === null) return {};
  if (typeof result !== "object" || Array.isArray(result)) throw new Error(`Risposta di classic.${event} non valida`);
  const { block, preventContinuation, stopReason, additionalContext, allow: _allow, ask, deny, ...specific } = result as Data;
  if (additionalContext !== undefined && (!Array.isArray(additionalContext) || additionalContext.some(item => typeof item !== "string"))) throw new Error("additionalContext richiede un elenco di testi");
  const decision = event !== "PreToolUse" ? {} : deny ? { permissionDecision: "deny", permissionDecisionReason: String(deny) } : ask ? { permissionDecision: "ask", permissionDecisionReason: String(ask) } : {};
  const fields = { ...specific, ...decision, ...(additionalContext?.length ? { additionalContext: additionalContext.join("\n") } : {}) };
  return { ...(typeof block === "string" ? { decision: "block", reason: block } : {}), ...(preventContinuation === true ? { continue: false } : {}), ...(typeof stopReason === "string" ? { stopReason } : {}),
    ...(Object.keys(fields).length ? { hookSpecificOutput: { hookEventName: event, ...fields } } : {}) };
}

export function bindClassicMod(api: ExtensionApi, binding: ClassicBinding): void {
  const event = binding.event.slice(PREFIX.length);
  bindCommandHook(api, normalizeHookSpec({ command: "mod" }, event), {
    source: binding.source, root: binding.root, data: binding.data, cwd: binding.root, env: {}, options: {}, signal: binding.signal, context: binding.context,
    run: async (payload, signal): Promise<EventOutcome | void> => {
      const input = JSON.parse(JSON.stringify(payload)) as Data;
      const result = await binding.run(event === "PreToolUse" ? { ...input, tool: input["tool_name"], input: input["tool_input"] } : input, signal);
      const output = classicOutput(result, event);
      return Object.keys(output).length ? hookOutcome(output, event) : undefined;
    },
  });
}
