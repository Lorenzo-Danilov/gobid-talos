import { updatePluginScope, type PluginScope } from "../plugins/scopes.js";
import { normalizePluginOptions } from "../plugins/options.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative } from "node:path";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption } from "./selector.js";
import { pluginName, pluginPath, pluginJson } from "../plugins/paths.js";
import { normalizeMcpConfig } from "../mcp/config.js";
import { type PluginDescriptor } from "../plugins/manifest.js";
import { installedPlugins, updatePlugin } from "../plugins/store.js";
import { tr } from "./i18n.js";
import { HOOK_EVENTS } from "../hooks/spec.js";
import { recordOrEmpty } from "../core/values.js";

export interface PluginPanelOptions { ctl: InputControl; theme: TuiTheme; terminalColumns(): number; signal: AbortSignal }
export async function editPluginComponent(plugin: PluginDescriptor, opts: PluginPanelOptions): Promise<boolean> {
  const common = { ...opts, commandList: true, wide: true, fullHeight: true };
  const choice = await selectOption({ ...common, title: tr("Aggiungi o modifica componente", "Add or edit component"), options: [
    { label: "Skill", detail: "skills/<nome>/SKILL.md", value: "skill" },
    { label: tr("Comando", "Command"), detail: "commands/<nome>.md", value: "command" },
    { label: tr("Agente", "Agent"), detail: "agents/<nome>.md", value: "agent" },
    { label: "Hook", detail: "hooks/hooks.json", value: "hook" },
    { label: "MCP", detail: ".mcp.json", value: "mcp" },
  ] });
  if (!choice || opts.signal.aborted) return false;
  const input = (label: string, initialValue = "", secret = false) => opts.ctl.promptInput(label, { panelTitle: `${plugin.name} · ${choice.label}`, initialValue, maxLength: 30000, secret });
  const save = async (path: string, content: string) => {
    const file = pluginPath(plugin.root, path);
    const confirm = await selectOption({ ...common, title: tr("Salva componente", "Save component"), options: [
      { label: existsSync(file) ? tr("Sovrascrivi componente", "Replace component") : tr("Salva", "Save"), detail: path, value: true },
      { label: tr("Annulla", "Cancel"), detail: "", value: false },
    ] });
    if (!confirm?.value || opts.signal.aborted) return false;
    mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, content, { encoding: "utf8", mode: 0o600 }); return true;
  };
  if (["skill", "command", "agent"].includes(choice.value)) {
    const name = await input(tr("Nome del componente (nome esistente per modificarlo)", "Component name (existing name to edit)"));
    if (!name?.trim()) return false;
    const id = pluginName(name.trim());
    const path = choice.value === "skill" ? `skills/${id}/SKILL.md` : `${choice.value === "command" ? "commands" : "agents"}/${id}.md`;
    const file = pluginPath(plugin.root, path);
    const text = await input(tr("Markdown completo: frontmatter e istruzioni", "Complete Markdown: frontmatter and instructions"), existsSync(file) ? readFileSync(file, "utf8") : `---\nname: ${id}\ndescription: Descrivi quando usare questo componente\n---\n\n`);
    if (!text?.trim()) return false;
    const saved = await save(path, text);
    if (saved) {
      const overlayFile = pluginPath(plugin.root, ".talos-plugin/plugin.json");
      const overlay = existsSync(overlayFile) ? pluginJson(overlayFile) : {};
      const key = choice.value === "skill" ? "skills" : choice.value === "command" ? "commands" : "agents";
      const previous = overlay[key];
      overlay[key] = [...new Set([...(Array.isArray(previous) ? previous.filter((value): value is string => typeof value === "string") : typeof previous === "string" ? [previous] : []), choice.value === "skill" ? "./skills" : `./${key}`])];
      mkdirSync(dirname(overlayFile), { recursive: true });
      writeFileSync(overlayFile, JSON.stringify(overlay, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
    }
    return saved;
  }
  if (choice.value === "hook") {
    const event = await selectOption({ ...common, title: tr("Evento dell’hook", "Hook event"), options: HOOK_EVENTS.map(value => ({ label: value, detail: "", value })) });
    if (!event) return false;
    const command = await input(tr("Comando shell dell’hook", "Hook shell command")); if (!command?.trim()) return false;
    const matcher = await input(tr("Matcher regex facoltativo (es. Bash|Edit|Write)", "Optional regex matcher (e.g. Bash|Edit|Write)")); if (matcher === null) return false;
    if (matcher) new RegExp(matcher);
    const file = pluginPath(plugin.root, "hooks/hooks.json"), config = existsSync(file) ? pluginJson(file) : {};
    const hooks = { ...recordOrEmpty(config["hooks"]) };
    hooks[event.value] = [...(Array.isArray(hooks[event.value]) ? hooks[event.value] as unknown[] : []), { matcher, hooks: [{ type: "command", command: command.trim(), timeout: 30 }] }];
    return save("hooks/hooks.json", JSON.stringify({ ...config, hooks }, null, 2) + "\n");
  }
  const name = await input(tr("Nome del server MCP", "MCP server name")); if (!name?.trim()) return false;
  const id = pluginName(name.trim());
  const file = pluginPath(plugin.root, ".mcp.json"), config = existsSync(file) ? pluginJson(file) : {};
  const previous = recordOrEmpty(config["mcpServers"])[id];
  const text = await input(tr("Configurazione JSON del server (command/args/env oppure url/headers)", "Server JSON configuration (command/args/env or url/headers)"), JSON.stringify(previous ?? { type: "stdio", command: "", args: [], env: {} }, null, 2), true);
  if (text === null) return false;
  const server = normalizeMcpConfig(JSON.parse(text));
  return save(".mcp.json", JSON.stringify({ ...config, mcpServers: { ...recordOrEmpty(config["mcpServers"]), [id]: server } }, null, 2) + "\n");
}
export async function configurePlugin(plugin: PluginDescriptor, env: NodeJS.ProcessEnv, opts: PluginPanelOptions, scope: PluginScope = "user"): Promise<void> {
  const record = installedPlugins(env).find(record => record.name === plugin.name);
  if (!record) throw new Error(tr("Questo plugin non è installato.", "This plugin is not installed."));
  const options = { ...record.options };
  if (plugin.outputStyles?.length) {
    const selected = await selectOption({ ...opts, commandList: true, wide: true,
      title: tr("Stile delle risposte", "Response style"), fullHeight: true, signal: opts.signal,
      options: [{ label: "Default", detail: "", value: "default" }, ...plugin.outputStyles.map(path => ({ label: path.split(/[\\/]/).at(-1)!.replace(/\.md$/, ""), detail: "", value: path.split(/[\\/]/).at(-1)!.replace(/\.md$/, "") }))] });
    if (!selected) return; options["outputStyle"] = selected.value;
  }
  for (const [key, value] of Object.entries(plugin.userConfig)) {
    const field = recordOrEmpty(value);
    const choices = field["options"] ?? field["enum"];
    if (field["multiple"] !== true && (field["type"] === "boolean" || Array.isArray(choices))) {
      const values = field["type"] === "boolean" ? ["true", "false"] : choices as string[];
      const picked = await selectOption({ ...opts, commandList: true, wide: true, fullHeight: true, title: String(field["title"] ?? key),
        options: values.map(value => ({ label: value, detail: value === options[key] ? tr("Attuale", "Current") : String(field["description"] ?? ""), value })) });
      if (!picked) return; options[key] = picked.value; continue;
    }
    const text = await opts.ctl.promptInput(String(field["title"] ?? field["description"] ?? key), {
      panelTitle: `${plugin.name} · ${key}`, initialValue: options[key] ?? String(field["default"] ?? ""), maxLength: 8000,
      secret: field["sensitive"] === true || field["secret"] === true,
    });
    if (text === null || opts.signal.aborted) return;
    if (field["required"] === true && !text.trim()) throw new Error(`Valore obbligatorio: ${key}`);
    options[key] = text;
  }
  if (scope === "user") updatePlugin(env, plugin.name, { options: normalizePluginOptions(plugin.userConfig, options) });
  else updatePluginScope(env, plugin.name, scope, { options: normalizePluginOptions(plugin.userConfig, options) }, plugin.userConfig);
}
