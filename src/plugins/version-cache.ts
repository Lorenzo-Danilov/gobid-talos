import { rememberPluginVersion } from "./version-lifecycle.js";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { talosConfigDir } from "../core/env-paths.js";
import { pluginName, pluginPath } from "./paths.js";
import { inspectPlugin, type PluginDescriptor } from "./manifest.js";
import { copyPluginDirectory, pluginDigest } from "./files.js";
export interface PluginVersion { readonly plugin: PluginDescriptor; readonly pinnedDigest: string; readonly pinnedVersion: string }
export function cachedPluginVersion(env: NodeJS.ProcessEnv, name: string, digest: string, version: string): string {
  pluginName(name); if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error("Digest della versione plugin non valido");
  const root = pluginPath(join(talosConfigDir(env), "plugins"), `.versions/${name}/${digest}`);
  if (!existsSync(root)) throw new Error(`Versione plugin ${name}@${version} non disponibile nella cache: importa la sorgente nello scope richiesto`);
  const descriptor = inspectPlugin(root);
  if (descriptor.name !== name || descriptor.version !== version || pluginDigest(root) !== digest) throw new Error("Versione plugin pinnata non corrispondente o modificata");
  return root;
}
export function cachePluginVersion(env: NodeJS.ProcessEnv, source: string): PluginVersion {
  const plugin = inspectPlugin(source), digest = pluginDigest(source), versions = join(talosConfigDir(env), "plugins", ".versions", plugin.name), target = join(versions, digest);
  mkdirSync(versions, { recursive: true, mode: 0o700 });
  if (!existsSync(target)) {
    const temporary = join(versions, ".staging-" + randomUUID());
    try {
      copyPluginDirectory(source, temporary);
      const copied = inspectPlugin(temporary); if (copied.name !== plugin.name || copied.version !== plugin.version || pluginDigest(temporary) !== digest) throw new Error("Plugin cambiato durante la copia della versione");
      try { renameSync(temporary, target); } catch (error) { if (!existsSync(target)) throw error; }
    } finally { rmSync(temporary, { recursive: true, force: true }); }
  }
  const root = cachedPluginVersion(env, plugin.name, digest, plugin.version);
  rememberPluginVersion(env, root);
  return { plugin: inspectPlugin(root), pinnedDigest: digest, pinnedVersion: plugin.version };
}
