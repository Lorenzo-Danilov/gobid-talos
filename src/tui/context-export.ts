import { errorText } from "../core/values.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { freePath, parseChatExport } from "./chat-export.js";
import { resolveFsPath } from "../core/fs-path.js";
import type { ContextPartKey, ContextReading } from "./context-meter.js";
import type { ContextSettingsSummary } from "./context-commands.js";
import type { ExportOutcome } from "./export-command.js";
import { tr } from "./i18n.js";

export interface ContextNumbers {
  readonly windowTokens: number;
  readonly usableTokens: number;
  readonly usedTokens: number;
  readonly freeTokens: number;
  readonly usedPercent: number;
  readonly messagesTokens: number;
  readonly toolsTokens: number;
  readonly mcpTokens: number;
  readonly systemTokens: number;
  readonly archivedTokens: number;
  readonly sessionNodes: number;
  readonly autoCompactAtTokens: number | null;
  readonly checkpointAtTokens: number | null;
}

const whole = (value: number): number => Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;

export function contextNumbers(reading: ContextReading, settings: ContextSettingsSummary): ContextNumbers {
  const part = (key: ContextPartKey): number => whole(reading.parts?.find(item => item.key === key)?.tokens ?? 0);
  const used = whole(reading.tokens), window = whole(reading.window);
  return {
    windowTokens: window, usableTokens: whole(settings.usable), usedTokens: used, freeTokens: Math.max(0, window - used),
    usedPercent: window ? Math.round(used / window * 1000) / 10 : 0,
    messagesTokens: part("messages"), toolsTokens: part("tools"), mcpTokens: part("mcp"), systemTokens: part("system"),
    archivedTokens: whole(reading.archived.reduce((sum, block) => sum + block.tokens, 0)), sessionNodes: whole(reading.nodes),
    autoCompactAtTokens: settings.autoCompactAt === null ? null : whole(settings.autoCompactAt),
    checkpointAtTokens: settings.checkpointAt === null ? null : whole(settings.checkpointAt),
  };
}

function labels(): Readonly<Record<keyof ContextNumbers, string>> {
  return {
    windowTokens: tr("Finestra del modello (token)", "Model window (tokens)"),
    usableTokens: tr("Finestra utile (token)", "Usable window (tokens)"),
    usedTokens: tr("Contesto in uso, stima (token)", "Context in use, estimate (tokens)"),
    freeTokens: tr("Spazio libero (token)", "Free space (tokens)"),
    usedPercent: tr("Finestra occupata (%)", "Window in use (%)"),
    messagesTokens: tr("Messaggi (token)", "Messages (tokens)"),
    toolsTokens: tr("Strumenti (token)", "Tools (tokens)"),
    mcpTokens: tr("Strumenti MCP (token)", "MCP tools (tokens)"),
    systemTokens: tr("Istruzioni di sistema (token)", "System instructions (tokens)"),
    archivedTokens: tr("Cronologia archiviata (token)", "Archived history (tokens)"),
    sessionNodes: tr("Nodi della chat", "Chat nodes"),
    autoCompactAtTokens: tr("Compattazione automatica a (token)", "Auto-compact at (tokens)"),
    checkpointAtTokens: tr("Checkpoint a (token)", "Checkpoint at (tokens)"),
  };
}

export function renderContextNumbers(numbers: ContextNumbers, format: "markdown" | "json", now = new Date()): string {
  if (format === "json") return JSON.stringify({ version: 1, exportedAt: now.toISOString(), context: numbers }, null, 2) + "\n";
  const names = labels();
  const rows = (Object.keys(names) as (keyof ContextNumbers)[]).map(key => `| ${names[key]} | ${numbers[key] ?? "-"} |`);
  return [`# ${tr("Uso del contesto", "Context usage")}`, "", now.toISOString(), "",
    `| ${tr("Voce", "Item")} | ${tr("Valore", "Value")} |`, "| --- | ---: |", ...rows].join("\n") + "\n";
}

export function runContextExport(args: string, numbers: ContextNumbers, cwd: string, now = new Date()): ExportOutcome {
  const request = parseChatExport(args);
  try {
    const name = `talos-context-${now.toISOString().slice(0, 10)}${request.format === "json" ? ".json" : ".md"}`;
    const path = request.path ? resolveFsPath(cwd, request.path) : freePath(join(cwd, name));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, renderContextNumbers(numbers, request.format, now), { flag: "wx", mode: 0o600 });
    return { text: tr("Numeri del contesto esportati in {path}.", "Context numbers exported to {path}.", { path }), failed: false };
  } catch (error) {
    return { text: (error as NodeJS.ErrnoException).code === "EEXIST" ? tr("Il file esiste già: scegli un altro nome.", "The file already exists: choose another name.")
      : tr("Esportazione non riuscita: {error}", "Export failed: {error}", { error: errorText(error) }), failed: true };
  }
}
