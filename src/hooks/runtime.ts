import { mkdirSync } from "node:fs";
import { talosConfigDir } from "../core/env-paths.js";
import { permittedHooks } from "../core/managed-policy.js";
import { safeMode } from "../core/safe-mode.js";
import { runtimeEnvironmentView } from "../core/runtime-environment.js";
import { dirname, join } from "node:path";
import type { ExtensionHost } from "../extensions/loader.js";
import { bindCommandHook, executeBoundHook, type HookRun, type HookBindingOptions } from "./bind.js";
import { readHooks, hooksPath } from "./store.js";
import { type CommandHook, type HookScope } from "./definition.js";

export interface HookStatus { readonly key: string; readonly scope: HookScope; readonly hook: CommandHook; readonly active: boolean; readonly requiresTrust: boolean; readonly lastRun?: HookRun }
export class HookRuntime {
  readonly errors = new Map<string, string>();
  private readonly approved = new Map<string, string>();
  private readonly registrations = new Set<string>();
  private readonly runs = new Map<string, HookRun>();
  private entries: readonly HookStatus[] = [];
  private abort = new AbortController();
  constructor(private readonly host: ExtensionHost, readonly env: NodeJS.ProcessEnv, readonly cwd: string,
    private readonly trusted: boolean, private readonly context: () => Record<string, unknown> = () => ({}),
    private readonly evaluate?: HookBindingOptions["evaluate"], private readonly onSessionStart?: HookBindingOptions["onSessionStart"]) {}
  approve(scope: HookScope, id: string): void {
    const hook = readHooks(this.env, this.cwd, scope).find(hook => hook.id === id);
    if (hook) this.approved.set(`${scope}:${id}`, JSON.stringify(hook));
  }
  inventory(): readonly HookStatus[] { return this.entries.map(entry => ({ ...entry, lastRun: this.runs.get(entry.key) })); }
  private options(entry: HookStatus, signal = this.abort.signal): HookBindingOptions {
    const root = dirname(hooksPath(this.env, this.cwd, entry.scope));
    const data = entry.scope === "managed" ? join(talosConfigDir(this.env), "managed-hook-data", entry.hook.id) : join(root, "hook-data", entry.hook.id);
    mkdirSync(data, { recursive: true, mode: 0o700 });
    return { source: hooksPath(this.env,this.cwd,entry.scope), root, data, cwd: this.cwd, env: runtimeEnvironmentView(this.env, entry.hook.env), options: {}, signal, context: this.context, evaluate: this.evaluate, onSessionStart: this.onSessionStart,
      onRun: run => this.runs.set(entry.key, run) };
  }
  bindings(): readonly import("./scoped.js").ScopedHook[] {
    return this.entries.filter(entry => entry.active).map(entry => ({ hook: entry.hook, options: this.options(entry) }));
  }
  async reload(): Promise<void> {
    this.abort.abort(); this.abort = new AbortController(); this.errors.clear();
    for (const id of this.registrations) await this.host.setBundle(id, null);
    this.registrations.clear(); const entries: HookStatus[] = [], safe = safeMode(this.env);
    for (const scope of ["managed", ...permittedHooks(this.env, safe ? [] : ["user", "project"] as const)] as const) {
      let hooks: readonly CommandHook[];
      try { hooks = readHooks(this.env, this.cwd, scope); } catch { this.errors.set(scope, "Configurazione hook non leggibile o non valida; il file è stato conservato"); continue; }
      for (const hook of hooks) {
        const key = `${scope}:${hook.id}`, requiresTrust = scope === "project" && !this.trusted && this.approved.get(key) !== JSON.stringify(hook);
        const entry = { key, scope, hook, active: hook.enabled && !requiresTrust, requiresTrust };
        try {
          if (entry.active) {
            const id = `hook:${key}`, options = this.options(entry);
            await this.host.setBundle(id, api => bindCommandHook(api, hook, options)); this.registrations.add(id);
          }
          entries.push(entry);
        } catch { this.errors.set(key, "Hook non caricato; controlla configurazione e permessi"); entries.push({ ...entry, active: false }); }
      }
    }
    this.entries = entries;
    const keys = new Set(entries.map(entry => entry.key));
    for (const key of this.runs.keys()) if (!keys.has(key)) this.runs.delete(key);
  }
  async test(key: string, payload: Record<string, unknown>, signal: AbortSignal) {
    const entry = this.inventory().find(entry => entry.key === key);
    if (!entry) throw new Error("Hook non trovato");
    return executeBoundHook(entry.hook, { ...this.context(), ...payload, hook_event_name: entry.hook.event, cwd: this.cwd, test: true },
      this.options(entry, AbortSignal.any([signal, this.abort.signal])));
  }
  close(): void { this.abort.abort(); for (const id of this.registrations) void this.host.setBundle(id, null); this.registrations.clear(); this.entries = []; }
}
