import { findAgentType, loadAgentTypes, type AgentType } from "./agent-types.js";
import { CliArgumentError } from "./cli-args.js";
import { readConfigObject } from "./config-storage.js";
import { globalConfigPath } from "./global-config-file.js";
import { interfaceText as tr } from "./translator.js";

export type MainAgent = Pick<AgentType, "name" | "instructions" | "tools" | "model" | "source">;

function savedAgentName(env: NodeJS.ProcessEnv): string | undefined {
  const path = globalConfigPath(env);
  try {
    const value = path ? readConfigObject(path)["agent"] : undefined;
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  } catch { return undefined; }
}

export function chosenMainAgent(cwd: string, env: NodeJS.ProcessEnv, projectTrusted: boolean): MainAgent | undefined {
  const requested = env["TALOS_AGENT"]?.trim(), name = requested || savedAgentName(env);
  if (!name) return undefined;
  const types = loadAgentTypes(cwd, env, Boolean(requested) && projectTrusted).filter(type => !type.fork), found = findAgentType(types, name);
  if (!found && !requested) {
    process.stderr.write(tr("L'agente {name} delle tue impostazioni non esiste più: parto senza", "The {name} agent in your settings no longer exists: starting without it", { name }) + "\n");
    return undefined;
  }
  if (!found) {
    throw new CliArgumentError("agente non trovato: {name}. Puoi usare: {names}", "agent not found: {name}. You can use: {names}", { name, names: types.map(type => type.name).join(", ") });
  }
  return { name: found.name, source: found.source, ...(found.instructions ? { instructions: found.instructions } : {}),
    ...(found.tools ? { tools: found.tools } : {}), ...(found.model ? { model: found.model } : {}) };
}
