import { currentToolPattern } from "../core/former-names.js";
import {shellCwd} from "../tools/shell-cwd.js";
import type { ExtensionApi, EventName, ExtensionEvents, EventOutcome } from "../extensions/types.js";
import type { PluginHook } from "../plugins/manifest.js";
import { runPluginHook, hookFailureBlocks } from "../plugins/hooks.js";
import { asShellHook, matchesHookCondition } from "./condition.js";
import { runtimeEvents } from "../core/runtime-events.js";
import { rewriteToolOutput } from "./tool-output.js";

const events: Record<string, EventName> = { SessionStart: "session_start", SessionEnd: "session_shutdown", UserPromptSubmit: "before_agent_start", PreToolUse: "tool_call", PostToolUse: "tool_result", MessageDisplay: "message_display" };
const aliases: Record<string, string> = { bash: "Bash", read_file: "Read", write_file: "Write", edit_file: "Edit", grep: "Grep", glob: "Glob", list_dir: "LS", agent: "Agent" };
export interface HookRun { readonly at: number; readonly durationMs: number; readonly ok: boolean; readonly blocked: boolean; readonly timeout: boolean }
export interface HookBindingOptions {
  source?: string;
  root: string; data: string; cwd: string; env: NodeJS.ProcessEnv; options: Record<string, string>;
  onAsyncResult?: (outcome: EventOutcome | void) => void;
  allowOnce?: boolean;
  run?: (payload: unknown, signal: AbortSignal) => Promise<EventOutcome | void>;
  evaluate?: import("../plugins/hooks.js").HookEvaluationOptions["evaluate"];
  onSessionStart?: (result: import("../extensions/types.js").EventOutcome, context: Record<string, unknown>, signal: AbortSignal) => Promise<void>;
  signal: AbortSignal; context(): Record<string, unknown>; onRun?(run: HookRun): void;
}
export async function executeBoundHook(hook: PluginHook, payload: unknown, opts: HookBindingOptions): Promise<EventOutcome | void> {
  const at = Date.now();
  try {
    opts.signal.throwIfAborted();
    if (opts.run) {
      const outcome = await opts.run(payload, opts.signal);
      opts.onRun?.({ at, durationMs: Date.now() - at, ok: true, blocked: outcome?.block === true, timeout: false });
      return outcome;
    }
    return await runPluginHook(hook, payload, { ...opts, onComplete: report => opts.onRun?.({ at, durationMs: Date.now() - at, ok: report.ok, blocked: report.blocked, timeout: report.timeout }) });
  } catch {
    const block = hookFailureBlocks(hook);
    opts.onRun?.({ at, durationMs: Date.now() - at, ok: false, blocked: block, timeout: false });
    return block ? { block: true, reason: "Hook non eseguito o interrotto." } : undefined;
  }
}
export function bindCommandHook(api: ExtensionApi, hook: PluginHook, opts: HookBindingOptions): void {
  if (["Elicitation", "ElicitationResult", "MessageDisplay"].includes(hook.event) && ["prompt", "agent"].includes(hook.type ?? "command")) return;
  if (hook.event === "Setup" && hook.type && hook.type !== "command") return;
  if (hook.if && !["PreToolUse", "PostToolUse", "PostToolUseFailure", "PermissionRequest", "PermissionDenied"].includes(hook.event)) return;
  let owner = opts.context()["session_id"], workingDirectory = typeof owner === "string" ? shellCwd(owner, opts.cwd) : opts.cwd, directoryRevision = 0;
  const currentCwd = () => {
    const session = opts.context()["session_id"];
    if (session !== owner) { owner = session; workingDirectory = typeof owner === "string" ? shellCwd(owner, opts.cwd) : opts.cwd; directoryRevision++; }
    return workingDirectory;
  };
  api.on("lifecycle", payload => {
    currentCwd();
    if (payload.event === "CwdChanged" && (payload.data.session_id === undefined || payload.data.session_id === owner) && typeof payload.data.new_cwd === "string") {
      workingDirectory = payload.data.new_cwd; directoryRevision++; asyncContext = "";
    }
  });
  const event = events[hook.event];
  const matcher = !["MessageDisplay", "CwdChanged"].includes(hook.event) && hook.matcher ? new RegExp(currentToolPattern(hook.matcher)) : undefined;
  let startupContext = "", initialized = false;
  let asyncContext = "", consumed = false;
  const base = opts; opts = { ...base, onAsyncResult: outcome => {
    if (outcome?.systemAppend) asyncContext = (asyncContext + "\n" + outcome.systemAppend).slice(-64000);
    if (hook.asyncRewake && outcome?.block && !opts.signal.aborted) {
      const session = opts.context()["session_id"];
      if (typeof session === "string") runtimeEvents.publish(session, "hook", { event: hook.event, failure: outcome.reason });
    }
    base.onAsyncResult?.(outcome);
  } };
  api.on("before_agent_start", () => { const text = asyncContext; asyncContext = ""; return text ? { systemAppend: text } : undefined; });
  api.on("context", () => { const text = asyncContext; asyncContext = ""; return text ? { systemAppend: text } : undefined; });
  const bound = (signal: unknown) => signal instanceof AbortSignal ? { ...opts, signal: AbortSignal.any([opts.signal, signal]) } : opts;
  const initialize = async (value: Record<string, unknown>, signal?: AbortSignal) => {
    currentCwd(); workingDirectory = typeof owner === "string" ? shellCwd(owner, opts.cwd) : opts.cwd; directoryRevision++;
    const source = value["reason"] === "new" ? "clear" : value["source"] ?? value["reason"] ?? "startup";
    if (matcher && !matcher.test(String(source))) { initialized = true; startupContext = ""; return; }
    const result = await executeBoundHook(hook, { ...opts.context(), ...value, source, hook_event_name: hook.event, cwd: opts.cwd }, bound(signal));
    if (result?.sessionTitle && ["startup", "resume", "fork"].includes(String(source))) api.setSessionName(result.sessionTitle);
    if (result?.sessionStart) await opts.onSessionStart?.(result, { ...opts.context(), ...value, source }, signal ?? opts.signal);
    startupContext = result?.systemAppend ?? ""; initialized = true;
  };
  if (hook.event === "SessionStart") {
    api.on("session_start", payload => initialize({ ...payload }));
    api.on("session_initialize", async payload => { if (!initialized) await initialize({ source: "startup" }, payload.signal); });
    api.on("before_agent_start", async payload => {
      if (!initialized) await initialize({ source: "startup" }, payload.signal);
      return startupContext ? { systemAppend: startupContext } : undefined;
    });
    api.on("lifecycle", async payload => {
      if (payload.event !== "SessionStart" || payload.data["source"] !== "compact") return;
      if (matcher && !matcher.test("compact")) return;
      const { matcher: _matcher, ...data } = payload.data;
      const result = await executeBoundHook(hook, { ...opts.context(), ...data, source: "compact", hook_event_name: hook.event, cwd: currentCwd() }, bound(payload.signal));
      return result?.systemAppend ? { systemAppend: result.systemAppend } : undefined;
    });
    return;
  }
  const run = async (payload: Record<string, unknown>) => {
    if (hook.event === "UserPromptSubmit" && payload["promptAlreadyChecked"] === true) return;
    if (consumed && hook.once && opts.allowOnce) return;
    if (hook.event === "PostToolUse" && (payload["result"] as { isError?: boolean } | undefined)?.isError) return;
    const { signal, ...value } = payload as unknown as Record<string, unknown>, tool = String(value["toolName"] ?? "");
    const matchValue = tool || String(value["matcher"] ?? value["agent_type"] ?? value["source"] ?? value["trigger"] ?? value["mcp_server_name"] ?? value["command_name"] ?? "");
    const shell = asShellHook(tool, value["input"] as Record<string, unknown> ?? {}), shownTool = aliases[shell.tool] ?? shell.tool;
    if (!matchesHookCondition(hook.if, hook.event, shell.tool, shell.input)) return;
    if (matcher && !matcher.test(matchValue) && !matcher.test(shownTool)) return;
    let successful = false;
    const cwd = currentCwd(), revision = directoryRevision;
    const execution = { ...bound(signal), cwd, onAsyncResult: (outcome: EventOutcome | void) => {
      if (revision === directoryRevision && owner === opts.context()["session_id"]) opts.onAsyncResult?.(outcome);
    } };
    const result = await executeBoundHook(hook, { ...opts.context(), ...value, hook_event_name: hook.event, cwd: execution.cwd,
      ...(hook.event === "UserPromptSubmit" && (value.origin as { kind?: string } | undefined)?.kind === "plugin" ? { source: "system" } : {}),
      ...(tool ? { tool_name: shownTool, tool_input: shell.tool === tool ? value["input"] : shell.input, tool_response: value["result"] } : {}),
      ...(value["input"] && !tool ? { prompt: value["input"] } : {}) }, { ...execution, onRun: report => { successful = report.ok && !report.blocked; execution.onRun?.(report); } });
    if (hook.event === "CwdChanged" && (revision !== directoryRevision || owner !== opts.context()["session_id"])) return;
    if (hook.event === "WorktreeCreate") return { worktreeHandled: true, ...result };
    if (hook.event === "CwdChanged" && result?.sessionStart) await opts.onSessionStart?.(result, { ...opts.context(), ...value, source: "cwd_changed" }, execution.signal);
    if (hook.event === "UserPromptSubmit" && result?.sessionTitle) api.setSessionName(result.sessionTitle);
    if (hook.event === "Setup") { if (successful) consumed = true; return; }
    if (event === "tool_result" && (result?.systemAppend || result?.block || result?.toolOutputRewrite)) {
      const original = (payload as ExtensionEvents["tool_result"]).result;
      let part = original;
      if (result.toolOutputRewrite) {
        const replacement = rewriteToolOutput(tool, original, result.toolOutputRewrite.value, result.toolOutputRewrite.mcpOnly);
        if (replacement) part = replacement;
        else { successful = false; execution.onRun?.({ at: Date.now(), durationMs: 0, ok: false, blocked: false, timeout: false }); api.log("Hook PostToolUse: output sostitutivo incompatibile; conservato il risultato originale."); }
      }
      const feedback = result.systemAppend || (result.block ? result.reason || "Hook: risultato da esaminare." : "");
      if (feedback) part = { ...part, output: part.output + "\n\n[HOOK_CONTEXT]\n" + feedback,
        ...(part.content ? { content: [...part.content, { type: "text" as const, text: feedback }] } : {}) };
      if (successful) consumed = true;
      return { result: part };
    }
    if (successful) consumed = true;
    return result?.ask ? {...result,permissionHook:{event:hook.event,source:opts.source,matcher:hook.matcher,reason:result.reason??"L’hook richiede conferma."}} : result;
  };
  if (hook.event === "UserPromptSubmit") {
    api.on("user_prompt_inspect", payload => run({ input: payload.input, signal: payload.signal, ...(payload.origin ? { origin: payload.origin } : {}) }));
    api.on("lifecycle", payload => payload.event === "UserPromptSubmit" ? run({ ...payload.data, signal: payload.signal }) : undefined);
  }
  if (event) api.on(event, payload => run(payload as unknown as Record<string, unknown>));
  else api.on("lifecycle", payload => payload.event === hook.event ? run({ ...payload.data, signal: payload.signal }) : undefined);
}
