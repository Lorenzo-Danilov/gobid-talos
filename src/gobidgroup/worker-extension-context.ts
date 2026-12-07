import { sessionModelContext } from "../core/session-model-context.js";
import { kingdomLive } from "./kingdom-live.js";
import type { PiConfig } from "../core/config.js";
import type { Session } from "../core/session.js";
import type { ToolContext } from "../core/types.js";
import type { ToolRegistry } from "../tools/registry.js";
import type { HookHost } from "../hooks/scoped.js";
import type { PermissionState } from "../hooks/permission-state.js";
import { applyPermissionStateUpdates } from "../hooks/permission-state.js";
import { applyHookPermissionUpdates } from "../hooks/permission-updates.js";
import { preparationToolContext } from "../hooks/preparation-tools.js";
import { loadPermissionRules, permissionDecision } from "../core/permission-rules.js";
import { readPlainSettings } from "../core/settings-view.js";
import { createWorkerEnvironment, isWorkerEnvironment } from "../core/runtime-environment.js";
import { appendPluginContext, appendPluginOutput } from "../core/prompt-origin.js";

export function workerExtensionFactory(options: {
  spawnKingdom?:ToolContext["spawnKingdom"];kingdom?:ToolContext["kingdom"];
  commandClient?(): import("../extensions/command-service.js").CommandClient | undefined;
  notice?(text:string,id:string):void;
  config(): PiConfig; roots(): readonly string[] | undefined; env?: NodeJS.ProcessEnv;
  session: Session; tools: ToolRegistry; host: HookHost; signal: AbortSignal; trusted: boolean;
  confirm: ToolContext["confirm"]; ask?: ToolContext["ask"]; guard: NonNullable<ToolContext["guardToolCall"]>;
  commit(next: PermissionState, signal: AbortSignal): Promise<void>;
  filePolicy?: ToolContext["filePolicy"]; executionTarget?: ToolContext["executionTarget"];
}): (signal: AbortSignal) => ToolContext {
  const environment = options.env && isWorkerEnvironment(options.env) ? options.env : createWorkerEnvironment(options.env ?? process.env);
  const create = (signal: AbortSignal): ToolContext => {
    const bound = AbortSignal.any([options.signal, signal]), config = options.config(), env = environment;
    const get = () => ({ mode: options.config().permMode, roots: options.roots() ?? [] });
    const applyPermissionUpdates: NonNullable<ToolContext["applyPermissionUpdates"]> = (values, confirm, updateSignal) => applyHookPermissionUpdates({
      values, confirm, signal: updateSignal, env, cwd: config.cwd, trusted: options.trusted, session: options.session, guard: options.guard,
      applyState: changes => applyPermissionStateUpdates({ values: changes, env, cwd: config.cwd, trusted: options.trusted, get,
        commit: next => options.commit(next, updateSignal), confirm, signal: updateSignal, guard: options.guard }),
    });
    return preparationToolContext({ cwd: config.cwd, env, tools: options.tools, signal: bound,
      get commandClient() { return options.commandClient?.(); },
      publishSessionNotice:options.notice,spawnKingdom:options.spawnKingdom,kingdom:options.kingdom,
      resolveSessionAppendTarget:(id,signal)=>kingdomLive.appendTarget(options.session.id,id,signal),
      appendSessionNote: (id, message) => { bound.throwIfAborted(); return options.session.append(message, id); },
      sessionId: options.session.id, sessionDir: config.sessionDir, memoryDir: config.memoryDir,
      recordCommandContext: (plugin, context) => { bound.throwIfAborted(); return appendPluginContext(options.session, plugin, context, { cwd: config.cwd, env, fsRoots: options.roots(), filePolicy: options.filePolicy }); },
      recordCommandOutput: (plugin, text) => { bound.throwIfAborted(); return appendPluginOutput(options.session, plugin, text, { cwd: config.cwd, env, fsRoots: options.roots(), filePolicy: options.filePolicy }); },
      get modelContext() { return sessionModelContext(options.session,options.config()); },
      sessionMessages: () => options.session.nodeChain().map(node => node.message), extensionContextFactory: create,
      readSettings: input => readPlainSettings(options.config(), input, { env, trusted: options.trusted, session: options.session }),
      get fsRoots() { return options.roots(); }, currentFsRoots: options.roots,
      filePolicy: options.filePolicy, executionTarget: options.executionTarget,
      guardToolCall: options.guard, confirm: options.confirm, ask: options.ask, applyPermissionUpdates,
      permissionDecision: call => permissionDecision(loadPermissionRules(env, config.cwd, options.trusted, options.session), call, config.cwd, env),
      emitLifecycle: (event, data, signal) => options.host.emit("lifecycle", { event, data: { ...data, session_id: options.session.id }, signal }),
    }, options.host);
  };
  return create;
}
