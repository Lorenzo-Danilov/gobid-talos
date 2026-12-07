import type { ExtensionHost } from "../extensions/loader.js";
import type { HookHost } from "../hooks/scoped.js";
import { CommandQueue } from "../extensions/command-queue.js";
import type { CommandClient, CommandRequest } from "../extensions/command-service.js";
import type { PiConfig } from "../core/config.js";
import type { Session } from "../core/session.js";
import { appendPluginContext, appendPluginOutput } from "../core/prompt-origin.js";
import { commandInputIdentity, hasCommandInput, prepareCommandInput, type PreparedCommandInput, type CommandInputHost } from "../core/command-input.js";
import { loadTemplates } from "../prompts/templates.js";
import { findPromptCommand, promptCommandName, type McpPromptCommand } from "../mcp/prompt-commands.js";
import type { Skill } from "../skills/skills.js";
import type { ToolContext } from "../core/types.js";

export interface WorkerCommandClient extends CommandClient {
  bindWake(wake: () => void): void;
  drain(signal: AbortSignal): Promise<void>;
  close(): void;
}

export function createWorkerCommandClient(options: {
  host: ExtensionHost; hooks: HookHost; session: Session; config(): PiConfig; env: NodeJS.ProcessEnv;
  skills(): readonly Skill[]; prompts(): readonly McpPromptCommand[]; signal: AbortSignal; stopped(): boolean;
  roots(): readonly string[] | undefined; filePolicy?: ToolContext["filePolicy"]; trusted: boolean;
  run(text: string | readonly import("../core/types.js").ContentPart[], origin: CommandRequest["origin"], signal: AbortSignal, prepared?: PreparedCommandInput, accepted?: (text: string) => void): Promise<void>;
}): WorkerCommandClient {
  let wake: (() => void) | undefined, closed = false;
  const queue = new CommandQueue(() => wake?.());
  const ready = () => !closed && !options.signal.aborted && !options.stopped();
  const host: CommandInputHost = { commands: options.host.commands, publicApi: () => options.host.publicApi(),
    emit: (event, input) => options.hooks.emit(event, input), hasHandlers: event => options.hooks.hasHandlers(event) };
  const commands = () => ({ host, skills: options.skills(), prompts: options.prompts(), templates: loadTemplates(options.config().cwd, [], options.trusted) });
  const redaction = () => ({ cwd: options.config().cwd, env: options.env, fsRoots: options.roots(), filePolicy: options.filePolicy });
  const check = (signal: AbortSignal) => { signal.throwIfAborted(); if (!ready()) throw new Error("Il worker non è attivo"); };
  const runner: CommandClient["runner"] = {
    ready, sessionId: () => options.session.id,
    canonical: name => host.commands.has(name) ? name : (() => { const prompt = findPromptCommand(commands().prompts, name); return prompt ? promptCommandName(prompt) : name; })(),
    available: name => ready() && hasCommandInput(name, commands()), identity: name => commandInputIdentity(name, commands()),
    presentation: () => ({ isFullscreen: false, columns: 80 }),
    submit: (text, origin, signal, accepted) => { check(signal); return options.run(text, origin, signal, undefined, accepted); },
    execute: async (request, signal, revalidate) => {
      check(signal); const local = host.commands.get(request.command);
      if (local?.mode === "local" && !local.prepare) { const text = await local.run(request.args, host.publicApi()); return text ? { text } : {}; }
      const prepared = await prepareCommandInput(request, { ...commands(), sessionId: options.session.id, revalidate }, signal);
      if (prepared.input === null) return {};
      check(signal); revalidate?.();
      await options.run(prepared.input, request.origin, signal, prepared); return {};
    },
    recordContext: (context, origin, signal) => { check(signal); return appendPluginContext(options.session, origin.name, context, redaction()); },
    publish: (result, origin) => { if (!ready()) throw new Error("Il worker è stato chiuso"); if (result.text) return appendPluginOutput(options.session, origin.name, result.text, redaction()); },
  };
  const close = () => { if (closed) return; closed = true; queue.close(); options.signal.removeEventListener("abort", close); };
  options.signal.addEventListener("abort", close, { once: true }); if (options.signal.aborted) close();
  return { queue, runner, bindWake: value => { wake = value; }, close,
    drain: async signal => { while (queue.pending) { check(signal); await queue.drain(async task => { await task(signal); return true; }); } },
  };
}
