import { nativePluginSecret } from "./native-secrets.js";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { talosConfigDir } from "../core/env-paths.js";
import { recordOrEmpty } from "../core/values.js";


export function systemPluginSecret(env: NodeJS.ProcessEnv, name: string, action: "read" | "write" | "delete", value?: Record<string, string>): Record<string, string> {
  const helper = env["TALOS_PLUGIN_SECRET_HELPER"];
  const scope = createHash("sha256").update(talosConfigDir(env)).digest("hex").slice(0, 20);
  const args = helper ? [action, "talos-plugin", scope, name] : action === "read" ? ["lookup", "service", "talos", "scope", scope, "plugin", name]
    : action === "delete" ? ["clear", "service", "talos", "scope", scope, "plugin", name] : ["store", "--label=Talos plugin " + name, "service", "talos", "scope", scope, "plugin", name];
  if (!helper && (process.platform === "darwin" || process.platform === "win32")) return nativePluginSecret(process.platform, env, scope, name, action, value);
  if (!helper && process.platform !== "linux") throw new Error("Configura TALOS_PLUGIN_SECRET_HELPER per il portachiavi di questo sistema");
  const result = spawnSync(helper || "secret-tool", args, { env, input: action === "write" ? JSON.stringify(value ?? {}) : undefined,
    encoding: "utf8", shell: false, windowsHide: true, timeout: 5000, maxBuffer: 128000 });
  if (result.error || result.status !== 0 && !(result.status === 1 && (action === "read" || action === "delete"))) throw new Error("Portachiavi non disponibile o accesso rifiutato; nessun segreto trasferito nel file ordinario");
  if (action !== "read" || !result.stdout.trim()) return {};
  let data: unknown; try { data = JSON.parse(result.stdout); } catch { throw new Error("Risposta del portachiavi non valida"); }
  if (Object.values(recordOrEmpty(data)).some(value => typeof value !== "string")) throw new Error("Valori del portachiavi non validi");
  return recordOrEmpty(data) as Record<string, string>;
}
