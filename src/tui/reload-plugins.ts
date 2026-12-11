import { tr } from "./i18n.js";

export interface ReloadablePlugins {
  reload(signal?: AbortSignal): Promise<void>;
  loadedNames(): readonly string[];
  readonly errors: ReadonlyMap<string, string>;
}

export async function reloadPlugins(plugins: ReloadablePlugins, reloadSkills: () => void, signal?: AbortSignal): Promise<{ ok: boolean; text: string }> {
  const before = new Set(plugins.loadedNames());
  try { await plugins.reload(signal); reloadSkills(); }
  catch (error) { return { ok: false, text: tr("Ricarica dei plugin non riuscita: {p0}", "Plugin reload failed: {p0}", { p0: (error as Error).message }) }; }
  const after = plugins.loadedNames();
  const added = after.filter(name => !before.has(name)), removed = [...before].filter(name => !after.includes(name));
  const lines = [tr("Plugin ricaricati: {p0} attivi", "Plugins reloaded: {p0} active", { p0: after.length })];
  if (added.length) lines.push("  + " + added.join(", "));
  if (removed.length) lines.push("  - " + removed.join(", "));
  for (const [name, reason] of plugins.errors) lines.push("  ! " + name + ": " + reason);
  return { ok: plugins.errors.size === 0, text: lines.join("\n") };
}
