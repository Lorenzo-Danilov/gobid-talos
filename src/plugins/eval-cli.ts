import { buildConfig } from "../core/config.js";
import { applyStoredCredentials } from "../core/credentials.js";
import { defaultRegistry } from "../providers/registry.js";
import { ToolRegistry } from "../tools/registry.js";
import { registerPluginEvalTools } from "../tools/plugin-evals.js";
import type { AgentDeps } from "../core/agent.js";

type Base = Pick<AgentDeps, "provider" | "config">;
export async function runPluginEvalCommand(args: readonly string[], env: NodeJS.ProcessEnv, write: (text: string) => void,
  signal: AbortSignal, getBase?: (model?: string) => Base): Promise<number> {
  try {
    if (!args[0] || args[0].startsWith("-")) throw new Error("Uso: talos plugin eval <directory> [--list | --yes] [--runs N] [--threshold 0..1] [--model ID] [--no-baseline] [--allow-tools nomi] [--scaffold]");
    const input: Record<string, unknown> = { action: "run", path: args[0] };
    const seen = new Set<string>(); let approved = false, model: string | undefined;
    for (let index = 1; index < args.length; index++) {
      const flag = args[index]!; if (seen.has(flag)) throw new Error("Opzione duplicata: " + flag); seen.add(flag);
      if (flag === "--yes") approved = true;
      else if (flag === "--list") input["action"] = "list";
      else if (flag === "--no-baseline") input["baseline"] = false;
      else if (flag === "--scaffold") input["scaffold"] = true;
      else if (["--runs", "--threshold", "--model", "--allow-tools"].includes(flag)) {
        const value = args[++index]; if (!value || value.startsWith("--")) throw new Error("Valore mancante: " + flag);
        if (flag === "--model") model = value;
        else if (flag === "--allow-tools") { const names = value.split(","); if (names.some(name => !/^[\w.:-]{1,200}$/.test(name))) throw new Error("Tool grant non valido"); input["granted_tools"] = names; }
        else { const number = Number(value); if (!Number.isFinite(number) || flag === "--runs" && (!Number.isInteger(number) || number < 1 || number > 50) || flag === "--threshold" && (number < 0 || number > 1)) throw new Error("Valore non valido: " + flag); input[flag.slice(2)] = number; }
      } else throw new Error("Opzione eval sconosciuta: " + flag);
    }
    if (input["action"] === "run" && !approved) throw new Error("L’eval esegue codice del plugin e chiamate a pagamento al modello. Usa --list per validare; --yes autorizza l’esecuzione. Shell, scrittura e scaffold richiedono anche i grant espliciti.");
    signal.throwIfAborted();
    const tools = new ToolRegistry();
    let resolveBase = getBase;
    registerPluginEvalTools(tools, env, requested => {
      if (!resolveBase) {
        const configuredEnv = applyStoredCredentials(env), config = buildConfig({ cwd: process.cwd(), model, env: configuredEnv }), providers = defaultRegistry(configuredEnv);
        resolveBase = selection => { const resolved = providers.resolve(selection ?? config.model); if (!resolved) throw new Error("Modello eval non disponibile"); return { provider: resolved.provider, config: { ...config, model: resolved.modelId } }; };
      }
      return resolveBase(requested ?? model);
    });
    const result = await tools.get("plugin_eval")!.handler(input, { cwd: process.cwd(), env, tools, signal, confirm: async () => approved });
    if (typeof result !== "string") throw new Error("Risposta eval non valida");
    const text = result;
    write(text);
    if (input["action"] === "list") return 0;
    const report: unknown = JSON.parse(text);
    return report && typeof report === "object" && (report as Record<string, unknown>)["exitCode"] === 0 ? 0 : 1;
  } catch (error) { write(String(error)); return signal.aborted ? 130 : 2; }
}
