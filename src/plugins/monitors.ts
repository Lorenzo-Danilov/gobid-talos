import { existsSync, readFileSync, statSync } from "node:fs";
import { pluginPath } from "./paths.js";
import { recordOrEmpty } from "../core/values.js";
export interface PluginMonitor { readonly name: string; readonly command: string; readonly description: string; readonly when: string }
export function pluginMonitors(root: string, experimental: unknown): readonly PluginMonitor[] {
  const configured = recordOrEmpty(experimental)["monitors"], source = configured ?? (existsSync(pluginPath(root, "monitors/monitors.json")) ? "./monitors/monitors.json" : []);
  let raw: unknown = source;
  if (typeof source === "string") { const file = pluginPath(root, source); if (statSync(file).size > 128000) throw new Error("Configurazione monitor troppo grande"); raw = JSON.parse(readFileSync(file, "utf8")); }
  if (!Array.isArray(raw) || raw.length > 50) throw new Error("monitors deve essere una lista di massimo 50 elementi");
  const names = new Set<string>();
  return raw.map(value => {
    const data = recordOrEmpty(value);
    if (Object.keys(data).some(key => !["name", "command", "description", "when"].includes(key))) throw new Error("Campo monitor sconosciuto");
    if (typeof data["name"] !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(data["name"]) || names.has(data["name"])) throw new Error("Nome monitor non valido o duplicato"); names.add(data["name"]);
    if (typeof data["command"] !== "string" || !data["command"].trim() || data["command"].length > 16000 || /\$\{user_config\./.test(data["command"])) throw new Error("Comando monitor non valido: user_config non consentito");
    if (typeof data["description"] !== "string" || !data["description"].trim() || data["description"].length > 2000) throw new Error("Descrizione monitor non valida");
    const when = String(data["when"] ?? "always"); if (when !== "always" && !/^on-skill-invoke:[\w:-]+$/.test(when)) throw new Error("Trigger monitor non supportato");
    return { name: data["name"], command: data["command"], description: data["description"], when };
  });
}
