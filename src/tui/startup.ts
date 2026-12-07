import { TALOS_VERSION } from "../core/version.js";
import { talosArtwork } from "./talos-art.js";
import { tr } from "./i18n.js";
import type { TuiTheme } from "./branding.js";
import type { StatusData } from "./status-line.js";
import { fitLine, oneLine, padLine, terminalWidth, wrapText } from "./terminal-text.js";

function modelLabel(d: StatusData, t: TuiTheme, width: number): string {
  const model = oneLine(d.model).split("/").pop() || oneLine(d.model);
  const suffix = [d.effort ? t.muted(oneLine(d.effort)) : "", d.fast ? t.accent("fast") : ""].filter(Boolean).join(" ");
  const budget = Math.max(1, width - terminalWidth(suffix) - (suffix ? 1 : 0));
  return fitLine(t.silver(fitLine(model, budget)) + (suffix ? " " + suffix : ""), width);
}

export function permissionLabel(mode: string = "normal"): string {
  const labels: Record<string, string> = { normal: tr("Conferma azioni", "Ask before actions"), acceptEdits: tr("Modifiche automatiche", "Automatic edits"), plan: tr("Pianificazione", "Plan"), dontAsk: tr("Nega senza chiedere", "Don't ask"),
    bypassPermissions: tr("Bypass permessi", "Bypass permissions"), auto: tr("Revisione automatica", "Auto review") };
  return labels[mode] ?? labels["normal"]!;
}

function workspaceLabel(value: string, width: number): string {
  const path = oneLine(value);
  if (terminalWidth(path) <= width) return path;
  const end = path.replace(/[\\/]+$/, "");
  const split = Math.max(end.lastIndexOf("/"), end.lastIndexOf("\\"));
  if (split < 0) return fitLine(path, width);
  const suffix = "…" + end.slice(split);
  if (terminalWidth(suffix) >= width) return fitLine(suffix, width);
  const budget = width - terminalWidth(suffix);
  const prefix = oneLine(fitLine(end.slice(0, split), budget, false));
  const boundary = Math.max(prefix.lastIndexOf("/"), prefix.lastIndexOf("\\"));
  return (boundary >= 0 ? prefix.slice(0, boundary + 1) : prefix) + suffix;
}

export function buildTerminalStartup(d: StatusData, t: TuiTheme): readonly string[] {
  const available = Math.max(0, Math.floor(d.width) - 1);
  const framed = available >= 24;
  const inset = framed ? "  " : "";
  const inner = framed ? Math.min(88, available - 7) : available;
  const fullContent = Math.max(1, inner - terminalWidth(inset) * 2);
  const art = talosArtwork(Math.min(30, fullContent));
  const artWidth = Math.max(0, ...art.map(terminalWidth));
  const artBeside = art.length > 0 && fullContent >= artWidth + 3 + 35;
  const content = artBeside ? fullContent - artWidth - 3 : fullContent;
  const brand = t.accent(">_ ") + t.bold(t.silver("GobidGroup Talos"));
  const version = t.muted(`v${TALOS_VERSION}`);
  const gap = content - terminalWidth(brand) - terminalWidth(version);
  const body: string[] = gap >= 2
    ? [brand + " ".repeat(gap) + version]
    : [fitLine(brand, content), fitLine(version, content)];
  if (content >= 30) body.push(t.muted(fitLine(tr("Sviluppato da GobidGroup", "Developed by GobidGroup"), content)));
  body.push("");

  const labels = {
    model: tr("Modello", "Model"), workspace: "Workspace",
    permissions: tr("Permessi", "Permissions"), chat: "Chat",
  };
  const labelWidth = Math.max(...Object.values(labels).map(terminalWidth)) + 2;
  const stacked = content < labelWidth + 22;
  const valueWidth = Math.max(1, content - (stacked ? 2 : labelWidth));
  const field = (label: string, rows: readonly string[]): void => {
    if (stacked) {
      body.push(t.muted(label));
      body.push(...rows.map(line => "  " + line));
    } else {
      body.push(...rows.map((line, index) =>
        (index === 0 ? t.muted(padLine(label, labelWidth)) : " ".repeat(labelWidth)) + line));
    }
  };
  field(labels.model, [modelLabel(d, t, valueWidth)]);
  field(labels.workspace, [t.silver(workspaceLabel(d.cwd, valueWidth))]);
  const permission = (d.permissions === "auto" ? "! " : "") + permissionLabel(d.permissions);
  const permissionPaint = d.permissions === "auto" ? t.yellow : t.silver;
  field(labels.permissions, wrapText(permission, valueWidth, true).map(line => permissionPaint(line)));
  if (d.sessionLabel) field(labels.chat, [t.silver(fitLine(oneLine(d.sessionLabel), valueWidth))]);

  if (!framed) return body.map(line => fitLine(line, available));
  const decorated = artBeside
    ? Array.from({ length: Math.max(body.length, art.length) }, (_, i) =>
      padLine(body[i] ?? "", content) + "   " + (art[i] ?? ""))
    : art.length ? [...body, "", ...art.map(line => " ".repeat(Math.floor((fullContent - artWidth) / 2)) + line)] : body;
  const edge = (left: string, right: string) => " " + t.chatBorder(left + "─".repeat(inner + 2) + right);
  return [edge("╭", "╮"), ...decorated.map(line =>
    " " + t.chatBorder("│ ") + padLine(inset + fitLine(line, fullContent), inner) + t.chatBorder(" │")), edge("╰", "╯")];
}

export function buildStartupRuntime(d: StatusData, t: TuiTheme): string {
  const width = Math.max(1, d.width - 3);
  let line = modelLabel(d, t, width);
  const remaining = width - terminalWidth(line) - 3;
  if (remaining >= 8) line += t.dim(" · ") + t.muted(workspaceLabel(oneLine(d.cwd).replace(/\\/g, "/").split("/").filter(Boolean).slice(-2).join("/"), remaining));
  return fitLine("  " + line, Math.max(0, d.width - 1));
}
