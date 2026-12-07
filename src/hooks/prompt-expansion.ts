import type { HookHost } from "./scoped.js";

export interface PromptExpansion {
  readonly origin?: import("../core/prompt-origin.js").PromptOrigin;
  readonly prompt: string;
  readonly name: string;
  readonly args: string;
  readonly source: string;
  readonly type?: "slash_command" | "mcp_prompt";
}
export async function inspectPromptExpansion(host: HookHost | undefined, expansion: PromptExpansion, sessionId: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  await host?.emit("session_initialize", { signal });
  const submit = await host?.emit("user_prompt_inspect", { input: expansion.prompt, signal, ...(expansion.origin ? { origin: expansion.origin } : {}) }) ?? [];
  const reject = (outcomes: typeof submit) => { const denied = outcomes.find(outcome => outcome.block); if (denied) throw new Error(denied.reason || "Comando bloccato dall’hook"); };
  reject(submit); signal.throwIfAborted();
  const expanded = await host?.emit("lifecycle", { event: "UserPromptExpansion", data: { session_id: sessionId,
    input: expansion.prompt, prompt: expansion.prompt, expansion_type: expansion.type ?? "slash_command",
    command_name: expansion.name, command_args: expansion.args, command_source: expansion.source, ...(expansion.origin ? { origin: expansion.origin } : {}) }, signal }) ?? [];
  reject(expanded); signal.throwIfAborted();
  return [...submit, ...expanded].map(outcome => outcome.systemAppend).filter(Boolean).join("\n");
}
