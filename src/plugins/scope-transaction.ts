import { createHash } from "node:crypto";
import { join } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";
import { readConfigObject, updateConfigObject } from "../core/config-storage.js";
import { withLockSync } from "../gobidgroup/file-lock.js";
import { pluginScopeFiles } from "./scopes.js";
import { rememberPluginScopeFiles } from "./version-pins.js";
import { withPluginCacheLock } from "./version-lifecycle.js";
import { cachedPluginVersion, cachePluginVersion } from "./version-cache.js";
import { pluginDigest } from "./files.js";
import { pluginGraphErrors, type PluginGraphEntry } from "./graph-transaction.js";
import { pluginPath } from "./paths.js";
import { recordOrEmpty } from "../core/values.js";

export function pluginScopeGraphSnapshot(env: NodeJS.ProcessEnv): string {
  const files = pluginScopeFiles(env);
  return createHash("sha256").update(JSON.stringify([files.user, files.project, files.local].map(file => readConfigObject(file)))).digest("hex");
}
function merge(...layers: Record<string, unknown>[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const layer of layers) for (const [name, value] of Object.entries(layer)) {
    const row = { ...recordOrEmpty(result[name]), ...recordOrEmpty(value) };
    result[name] = { ...row, source: row["versionSource"] ?? row["source"] };
  }
  return result;
}
export function commitPluginScopeGraph(env: NodeJS.ProcessEnv, scope: "project" | "local", entries: readonly PluginGraphEntry[], expected: string, signal: AbortSignal): void {
  if (env["TALOS_PLUGIN_PROJECT_TRUSTED"] !== "1" || env["TALOS_NO_GLOBAL_CONFIG"] === "1") throw new Error("Scope plugin non disponibile o non fidato");
  withPluginCacheLock(env, () => {
    signal.throwIfAborted();
    const prepared = entries.map(entry => {
      if (pluginDigest(entry.plugin.root) !== entry.digest) throw new Error("Sorgente plugin cambiata dopo l’anteprima");
      const version = cachePluginVersion(env, entry.plugin.root);
      if (version.pinnedDigest !== entry.digest || version.plugin.name !== entry.plugin.name || version.plugin.version !== entry.plugin.version) throw new Error("Plugin cambiato durante la preparazione dello scope");
      return { entry, version };
    });
    const files = pluginScopeFiles(env), target = files[scope], other = files[scope === "project" ? "local" : "project"];
    rememberPluginScopeFiles(env, [target]);
    const snapshot = withLockSync(files.user, () => withLockSync(other, () => withLockSync(target, () => {
      if (pluginScopeGraphSnapshot(env) !== expected) throw new Error("Catalogo o scope plugin cambiato durante la conferma: nessun puntatore modificato");
      return { current: readConfigObject(target), user: readConfigObject(files.user), project: readConfigObject(files.project), local: readConfigObject(files.local) };
    })));
    const current = snapshot.current;
    {
      signal.throwIfAborted();
      if (pluginScopeGraphSnapshot(env) !== expected) throw new Error("Catalogo o scope plugin cambiato durante la conferma: nessun puntatore modificato");
      const user = recordOrEmpty(snapshot.user["plugins"]), project = recordOrEmpty(snapshot.project["plugins"]), local = recordOrEmpty(snapshot.local["plugins"]);
      const previous = recordOrEmpty(current["plugins"]), next = { ...previous };
      for (const { entry, version } of prepared) {
        const existing = recordOrEmpty(previous[entry.plugin.name]);
        const options = Object.fromEntries(Object.entries(recordOrEmpty(existing["options"])).filter(([key]) => Object.hasOwn(version.plugin.userConfig, key) || ["agent", "outputStyle"].includes(key)));
        next[entry.plugin.name] = { ...existing, enabled: entry.enabled, pinnedDigest: version.pinnedDigest, pinnedVersion: version.pinnedVersion, versionSource: entry.source, options,
          installedAt: existing["installedAt"] ?? Date.now(), updatedAt: Date.now() };
      }
      const selectedRoot = (name: string, row: Record<string, unknown>) => row["pinnedDigest"] !== undefined
        ? cachedPluginVersion(env, name, String(row["pinnedDigest"]), String(row["pinnedVersion"]))
        : pluginPath(join(talosConfigDir(env), "plugins"), typeof row["root"] === "string" ? row["root"] : name);
      const check = (before: Record<string, unknown>, after: Record<string, unknown>) => {
        const old = pluginGraphErrors(env, before, selectedRoot), errors = pluginGraphErrors(env, after, selectedRoot);
        for (const error of errors) if (!old.has(error) || entries.some(entry => error.startsWith(entry.plugin.name + ":") || error === "cycle:" + entry.plugin.name)) throw new Error("Grafo plugin incompatibile nello scope: " + error);
      };
      if (scope === "project") { check(merge(user, project), merge(user, next)); check(merge(user, project, local), merge(user, next, local)); }
      else check(merge(user, project, local), merge(user, project, next));
      withLockSync(files.user, () => withLockSync(other, () => updateConfigObject(target, latest => {
        signal.throwIfAborted();
        if (pluginScopeGraphSnapshot(env) !== expected) throw new Error("Catalogo o scope plugin cambiato durante la validazione: nessun puntatore modificato");
        return { ...latest, plugins: next };
      })));
    }
  });
}
