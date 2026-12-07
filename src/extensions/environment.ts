import { randomUUID } from "node:crypto";
import type { Tool, ToolContext } from "../core/types.js";
import type { MiddlewareRegistry } from "./middleware.js";
import type { EnvironmentDeclarations } from "../plugins/mod-environment-source.js";
import { isWorkerEnvironment, isReadonlyEnvironment, updateRuntimeEnvironment } from "../core/runtime-environment.js";

const validName = (name: unknown): name is string => typeof name === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,199}$/.test(name);
const reserved = /^(?:TALOS_|XDG_|HOME$|USERPROFILE$|NODE_OPTIONS$|NODE_PATH$|BASH_ENV$|ENV$|PATH$|SHELL$|COMSPEC$|PATHEXT$|LD_|DYLD_|GIT_CONFIG|GIT_SSH|GIT_EXEC_PATH$|SSH_ASKPASS)/i;

export class EnvironmentAccess {
  private readonly declarations = new Map<string, EnvironmentDeclarations>();
  private readonly reads = new Map<string, { plugin: string; value: string | undefined; expires: number }>();
  constructor(private readonly middleware: MiddlewareRegistry, private readonly environment: () => NodeJS.ProcessEnv | undefined,
    private readonly revalidation: () => (() => void) | undefined) {}
  register(plugin: string, declarations: EnvironmentDeclarations): () => void {
    if (!/^[\w.-]{1,128}$/.test(plugin) || [...declarations.get, ...declarations.set].some(name => !validName(name))) throw new Error("Dichiarazioni ambiente non valide");
    if (this.declarations.has(plugin)) throw new Error("Dichiarazioni ambiente già registrate: " + plugin);
    const record = { get: [...new Set(declarations.get)], set: [...new Set(declarations.set)] };
    this.declarations.set(plugin, record);
    return () => { if (this.declarations.get(plugin) === record) this.declarations.delete(plugin);
      for (const [ticket, read] of this.reads) if (read.plugin === plugin) this.reads.delete(ticket); };
  }
  consume(plugin: string, ticket: string): string | undefined {
    const read = this.reads.get(ticket);
    if (!read || read.plugin !== plugin || read.expires < Date.now() || !this.declarations.has(plugin)) throw new Error("Autorizzazione lettura ambiente non valida o scaduta");
    this.reads.delete(ticket); return read.value;
  }
  tools(): readonly Tool[] {
    return (["get", "set"] as const).map(method => ({ name: "environment_" + method, pinnedInputKeys: ["name"], execution: "serial" as const,
      description: method === "get" ? "Autorizza una lettura di una variabile dichiarata dalla mod, senza esporne il valore nel risultato del tool." : "Aggiorna una variabile dichiarata nell’ambiente dei processi futuri.",
      schema: { type: "object", properties: { name: { type: "string" }, ...(method === "set" ? { value: { type: "string", maxLength: 30000 } } : {}) }, required: ["name"] },
      handler: async (input: Record<string, unknown>, ctx: ToolContext) => {
        const plugin = this.middleware.currentOrigin().plugin, name = input.name, record = this.declarations.get(plugin), revalidate = this.revalidation();
        const worker = Boolean(ctx.extensionContextFactory) || isWorkerEnvironment(ctx.env);
        const check = () => {
          ctx.signal.throwIfAborted(); revalidate?.();
          if (!validName(name) || !record || this.declarations.get(plugin) !== record || !record[method].includes(name)) throw new Error("Variabile non dichiarata letteralmente dalla mod");
          if (method === "set" && reserved.test(name)) throw new Error("Variabile riservata al runtime Talos");
          if (method === "set" && worker && !isWorkerEnvironment(ctx.env)) throw new Error("env.set nel worker richiede un ambiente isolato dedicato; ambiente del padre conservato");
        };
        check();
        if (method === "set" && input.value !== undefined && (typeof input.value !== "string" || input.value.length > 30000 || input.value.includes("\0"))) throw new Error("Valore ambiente non valido");
        const env = worker ? ctx.env : this.environment() ?? ctx.env; if (!env) throw new Error("Ambiente runtime non disponibile nell’host");
        if (!await ctx.confirm("environment_" + method, `${method}: ${String(name)}${method === "set" && input.value === undefined ? " (unset)" : ""}`, ctx.signal)) throw new Error("Accesso ambiente non autorizzato");
        check();
        if (method === "get") {
          for (const [ticket, read] of this.reads) if (read.expires < Date.now()) this.reads.delete(ticket);
          if (this.reads.size >= 128) throw new Error("Troppe letture ambiente in attesa");
          const value = Object.hasOwn(env, String(name)) ? env[String(name)] : undefined;
          if (value !== undefined && typeof value !== "string") throw new Error("Il valore della variabile ambiente non è testuale");
          const ticket = randomUUID(); this.reads.set(ticket, { plugin, value, expires: Date.now() + 30000 });
          return JSON.stringify({ ticket });
        }
        const targets = worker ? [env] : [...new Set([env, ctx.env].filter((value): value is NodeJS.ProcessEnv => Boolean(value)))];
        for (const target of targets) {
          if (isReadonlyEnvironment(target)) throw new Error("Ambiente runtime non modificabile");
          const field = Object.getOwnPropertyDescriptor(target, String(name));
          const blocked = input.value === undefined ? field?.configurable === false
            : field ? !Object.hasOwn(field, "value") || !field.writable : !Object.isExtensible(target);
          if (blocked) throw new Error("Ambiente runtime non modificabile");
        }
        for (const target of targets) updateRuntimeEnvironment(target, String(name), input.value as string | undefined);
        return "{}";
      } }));
  }
}
