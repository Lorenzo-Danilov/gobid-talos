import { mkdirSync } from "node:fs";
import { ExtensionHost } from "../extensions/loader.js";
import type { ExtensionEvents, EventName } from "../extensions/types.js";
import { ToolRegistry } from "../tools/registry.js";
import { bindCommandHook, type HookBindingOptions } from "./bind.js";
import type { PluginHook } from "../plugins/manifest.js";

export type HookHost = Pick<ExtensionHost, "emit" | "hasHandlers">;
export interface ScopedHook { readonly hook: PluginHook; readonly options: HookBindingOptions }

export async function scopedHookHost(base: HookHost | undefined, bindings: readonly ScopedHook[], signal: AbortSignal,
  context: Record<string, unknown>, cwd: string, actions: { setSessionName?(name: string): void; onSessionStart?: HookBindingOptions["onSessionStart"] } = {}): Promise<{ host: HookHost; close(): void }> {
  const local = new ExtensionHost(new ToolRegistry(), cwd), controller = new AbortController();
  local.bind({ setSessionName: name => actions.setSessionName?.(name) });
  const bound = AbortSignal.any([signal, controller.signal]);
  await local.setBundle("scoped-hooks", api => {
    for (const binding of bindings) { mkdirSync(binding.options.data, { recursive: true, mode: 0o700 }); bindCommandHook(api, binding.hook, { ...binding.options,
      ...(actions.onSessionStart ? { onSessionStart: actions.onSessionStart } : {}),
      cwd, signal: AbortSignal.any([bound, binding.options.signal]), context: () => ({ ...binding.options.context(), ...context }) }); }
  });
  return { host: {
    hasHandlers: event => !!base?.hasHandlers(event) || local.hasHandlers(event),
    async emit<E extends EventName>(event: E, payload: ExtensionEvents[E]) {
      return [...await base?.emit(event, payload) ?? [], ...await local.emit(event, payload)];
    },
  }, close: () => { controller.abort(); void local.setBundle("scoped-hooks", null); } };
}
