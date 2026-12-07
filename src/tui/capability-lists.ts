import type { Skill } from "../skills/skills.js";
import type { ToolRegistry } from "../tools/registry.js";
import { plainText } from "./terminal-text.js";
import { tr } from "./i18n.js";
import { listMemories, readMemoryIndex } from "../core/project-memory.js";

const line = (value: string): string => plainText(value).replace(/\s+/g, " ").trim();

export function skillList(skills: readonly Skill[], commandsEnabled: boolean): { title: string; lines: string[] } {
  const lines: string[] = [];
  if (!skills.length) lines.push(tr("Nessuna skill caricata in questa sessione.", "No skills loaded in this session."));
  else if (!commandsEnabled) lines.push(tr("I comandi delle skill sono disabilitati.", "Skill commands are disabled."));
  for (const skill of [...skills].sort((a, b) => a.name.localeCompare(b.name))) {
    lines.push("", line(skill.name), `  ${line(skill.description)}`, `  ${line(skill.path)}`);
    if (commandsEnabled) lines.push(`  /skill:${skill.name}`);
    if (skill.disableModelInvocation) lines.push("  " + tr("Solo invocazione manuale", "Manual invocation only"));
  }
  return { title: tr("Skill disponibili ({count})", "Available skills ({count})", { count: skills.length }), lines };
}

export function memoryList(dir: string): { title: string; lines: string[] } {
  if (!dir) {
    return {
      title: tr("Memoria di progetto", "Project memory"),
      lines: [tr("Memoria disattivata (TALOS_AUTO_MEMORY=0).", "Memory is disabled (TALOS_AUTO_MEMORY=0).")],
    };
  }
  const entries = listMemories(dir);
  const index = readMemoryIndex(dir).trim();
  const lines: string[] = [line(dir), tr("/memory open apre la cartella.", "/memory open opens the folder."), ""];
  lines.push("MEMORY.md", ...(index ? index.split(/\r?\n/).map((l) => `  ${line(l)}`) : [`  ${tr("(vuoto)", "(empty)")}`]));
  if (entries.length) {
    lines.push("", tr("File", "Files"));
    for (const entry of entries) {
      lines.push(`  ${line(entry.file)} [${entry.type || "?"}]`, `    ${line(entry.description)}`);
    }
  }
  return { title: tr("Memoria di progetto ({count})", "Project memory ({count})", { count: entries.length }), lines };
}

export function mcpList(tools: ToolRegistry): { title: string; lines: string[] } {
  const servers = new Map<string, { name: string; description: string }[]>();
  for (const name of tools.names()) {
    const match = /^mcp__(.+?)__(.+)$/.exec(name) ?? /^([\w-]+)\.([\w.-]+)$/.exec(name);
    if (!match) continue;
    const entries = servers.get(match[1]!) ?? [];
    entries.push({ name: match[2]!, description: tools.get(name)?.description ?? "" });
    servers.set(match[1]!, entries);
  }
  const lines = [servers.size
    ? tr("Strumenti registrati nella sessione; lo stato della connessione non viene verificato.", "Tools registered in this session; connection status is not checked.")
    : tr("Nessun server MCP con strumenti registrati in questa sessione.", "No MCP servers with registered tools in this session.")];
  for (const [server, entries] of [...servers].sort(([a], [b]) => a.localeCompare(b))) {
    lines.push("", tr("{name} ({count} strumenti)", "{name} ({count} tools)", { name: line(server), count: entries.length }));
    for (const tool of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      lines.push(`  ${line(tool.name)}`, ...(tool.description ? [`    ${line(tool.description)}`] : []));
    }
  }
  return { title: tr("Server MCP ({count})", "MCP servers ({count})", { count: servers.size }), lines };
}
