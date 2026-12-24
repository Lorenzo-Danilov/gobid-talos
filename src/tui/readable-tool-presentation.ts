import type { ToolCallPart } from "../core/types.js";
import { tr } from "./i18n.js";
import { oneLine } from "./terminal-text.js";
import { workflowToolArg, workflowToolSummary } from "./workflow-tool-presentation.js";
import { teamMessagesOf, teamToolArg, teamToolLabel, teamToolSummary, type TeamMessage } from "./team-tool-presentation.js";
import { joinDotted } from "../core/text.js";
import { processCallTitle } from "./process-title.js";
import { explainFailure } from "./tool-failure.js";
import { computerArg, computerLabel, computerSummary, isComputerTool } from "./computer-presentation.js";

type Input = Readonly<Record<string, unknown>>;

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

function clipReadable(value: unknown, max: number): string {
  const text = oneLine(typeof value === "string" ? value : "").replace(CONTROL, "").trim();
  return text.length <= max ? text : text.slice(0, max - 1) + "…";
}

function siteOf(url: unknown): string {
  const text = typeof url === "string" ? url : "";
  try {
    const parsed = new URL(text);
    return clipReadable(parsed.host + (parsed.pathname === "/" ? "" : parsed.pathname), 70);
  } catch { return clipReadable(text, 70); }
}

function parsed(output: string): Input | null {
  if (output.length > 512_000) return null;
  try {
    const value = JSON.parse(output) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value as Input : null;
  } catch { return null; }
}

function shortId(value: unknown): string {
  const text = clipReadable(value, 64);
  return text.length > 8 ? text.slice(0, 8) : text;
}

const READABLE = new Set(["browser_open", "browser_read", "browser_click", "browser_type", "browser_screenshot", "browser_close", "workspace_sessions", "process_stop", "gobidgroup_status"]);

function planSummary(value: Input | null): string | null {
  const summary = value?.["summary"];
  if (!summary || typeof summary !== "object") return null;
  const counts = summary as Input;
  const count = (key: string): number => typeof counts[key] === "number" ? counts[key] as number : 0;
  const total = count("total");
  if (!total) return tr("Nessun piano attivo", "No active plan");
  if (counts["all_tasks_completed"] === true) return tr("Tutte le {count} attività completate", "All {count} tasks completed", { count: total });
  const parts = [tr("{count} attività", "{count} tasks", { count: total })];
  if (count("running")) parts.push(tr("{count} in corso", "{count} in progress", { count: count("running") }));
  if (count("pending")) parts.push(tr("{count} da fare", "{count} to do", { count: count("pending") }));
  if (count("completed")) parts.push(tr("{count} completate", "{count} completed", { count: count("completed") }));
  if (count("failed")) parts.push(tr("{count} fallite", "{count} failed", { count: count("failed") }));
  return joinDotted(parts);
}

function shellState(status: string): string {
  switch (status) {
    case "done": return tr("concluso", "finished");
    case "failed": return tr("fallito", "failed");
    case "killed": return tr("interrotto", "stopped");
    default: return clipReadable(status, 16);
  }
}

function stopSummary(output: string): string | null {
  if (/^terminato \S+$/.test(output)) return tr("Comando interrotto", "Command stopped");
  const already = /^\S+ is already (\w+)\.$/.exec(output);
  if (!already) return null;
  return tr("Comando già {status}, nulla da fare", "Command already {status}, nothing to do", { status: shellState(already[1]!) });
}

export function readableToolLabel(name: string): string | null {
  if (isComputerTool(name)) return computerLabel(name);
  const team = teamToolLabel(name);
  if (team) return team;
  switch (name) {
    case "browser_open": return "Browser";
    case "browser_read": return tr("Leggi pagina", "Read page");
    case "browser_click": return "Click";
    case "browser_type": return tr("Digita", "Type");
    case "browser_screenshot": return "Screenshot";
    case "browser_close": return tr("Chiudi pagina", "Close page");
    case "workspace_sessions": return tr("Sessioni", "Sessions");
    case "workflow": return "Workflow";
    default: return null;
  }
}

export function readableToolArg(call: Pick<ToolCallPart, "name" | "input"> & { readonly id?: string }): string | null {
  if (isComputerTool(call.name)) return computerArg(call);
  const team = teamToolArg(call.name, call.input);
  if (team !== null) return team;
  const input = call.input;
  const page = clipReadable(input["pageId"], 24);
  switch (call.name) {
    case "browser_open": return joinDotted([siteOf(input["url"]), input["forceNew"] === true ? tr("nuova pagina", "new page") : ""]);
    case "browser_read": case "browser_close": return page;
    case "browser_click": return joinDotted([clipReadable(input["element"], 40) || clipReadable(input["ref"], 24), page]);
    case "browser_type": {
      const key = clipReadable(input["key"], 24);
      return joinDotted([key ? tr("tasto {key}", "key {key}", { key }) : tr("compila {ref}", "fill {ref}", { ref: clipReadable(input["ref"], 24) }), page]);
    }
    case "browser_screenshot": {
      const width = input["width"], height = input["height"];
      return joinDotted([page, typeof width === "number" && typeof height === "number" ? `${width}×${height}` : ""]);
    }
    case "process_stop": case "bash_output": return clipReadable(processCallTitle(call), 70);
    case "process_monitor": return input["id"] ? clipReadable(processCallTitle(call), 70) : tr("tutti i comandi", "all commands");
    case "workflow": return workflowToolArg(input);
    case "gobidgroup_status": {
      const group = clipReadable(input["group"] ?? input["castle"], 40), task = clipReadable(input["task"], 12);
      if (group) return task ? `${group}/${task.toUpperCase()}` : group;
      return input["include_completed"] === true ? tr("intero piano, anche completate", "whole plan, including completed") : tr("intero piano", "whole plan");
    }
    case "workspace_sessions":
      return input["action"] === "send"
        ? joinDotted([tr("messaggio a un'altra sessione", "message to another session"), clipReadable(input["message"], 50)])
        : tr("elenco sessioni attive", "list active sessions");
    default: return null;
  }
}

function peerLabels(peers: readonly unknown[]): string {
  return peers.map(peer => {
    const value = peer && typeof peer === "object" ? peer as Input : {};
    return clipReadable(value["label"], 40) || shortId(value["id"]);
  }).filter(Boolean).join(", ");
}

export function innerCall(call: Pick<ToolCallPart, "name" | "input">): Pick<ToolCallPart, "name" | "input"> {
  if (call.name !== "execute" || call.input["mode"] !== "call" || typeof call.input["tool"] !== "string") return call;
  const args = call.input["args"];
  return { name: call.input["tool"], input: args && typeof args === "object" && !Array.isArray(args) ? args as Input : {} };
}

export function readableFailure(wrapped: Pick<ToolCallPart, "name" | "input"> | undefined, output: string): string | null {
  const call = wrapped && innerCall(wrapped);
  return computerSummary(call, output, true) ?? explainFailure(call, output);
}

export function teamOrOutput(wrapped: Pick<ToolCallPart, "name" | "input"> | undefined, output: string): string {
  const call = wrapped && innerCall(wrapped);
  return call && teamToolSummary(call.name, output) || output;
}

export function teamMessagesIn(wrapped: Pick<ToolCallPart, "name" | "input">, output: string): readonly TeamMessage[] {
  const call = innerCall(wrapped);
  return teamMessagesOf(call.name, call.input, output);
}

export function readableToolSummary(wrapped: Pick<ToolCallPart, "name" | "input"> | undefined, output: string): string | null {
  const call = wrapped && innerCall(wrapped);
  if (call?.name === "workflow") return workflowToolSummary(call.input, output);
  if (call && isComputerTool(call.name)) return computerSummary(call, output);
  const team = call && teamToolSummary(call.name, output);
  if (team) return team;
  if (call?.name === "memory_save") {
    const saved = /^memoria (creata|aggiornata): (.+)$/m.exec(output);
    if (saved) return (saved[1] === "creata" ? tr("creata", "created") : tr("aggiornata", "updated")) + " · " + saved[2]!.trim().replace(/^.*[\\/]/, "");
  }
  if (!call || !READABLE.has(call.name)) return null;
  const value = parsed(output.trim());
  switch (call.name) {
    case "browser_open": case "browser_read": {
      if (!value) return null;
      const elements = Array.isArray(value["elements"]) ? value["elements"].length : undefined;
      return joinDotted([clipReadable(value["title"], 60) || siteOf(value["url"]), elements === undefined ? "" : tr("{count} elementi", "{count} elements", { count: elements })]);
    }
    case "browser_click": case "browser_type":
      return value?.["status"] === "done" ? joinDotted([tr("Fatto", "Done"), siteOf(value["url"])]) : null;
    case "browser_screenshot": {
      const shot = /^Browser screenshot (\S+)(?: \((\d+)x(\d+)\))?/.exec(output.trim());
      if (!shot) return null;
      return joinDotted([tr("Immagine della pagina {id}", "Page image {id}", { id: clipReadable(shot[1], 24) }), shot[2] ? `${shot[2]}×${shot[3]}` : ""]);
    }
    case "browser_close": return value?.["status"] === "closed" ? tr("Pagina chiusa", "Page closed") : null;
    case "process_stop": return stopSummary(output.trim());
    case "gobidgroup_status": return planSummary(value);
    case "workspace_sessions": {
      if (!value) return null;
      if (value["status"] === "queued") return tr("Inviato, lo leggerà appena libera", "Sent, it will be read when free");
      if (!Array.isArray(value["peers"])) return null;
      const peers = value["peers"];
      if (!peers.length) return tr("Nessun'altra sessione attiva", "No other active sessions");
      const labels = peerLabels(peers);
      return peers.length === 1 ? tr("1 sessione attiva: {labels}", "1 active session: {labels}", { labels })
        : tr("{count} sessioni attive: {labels}", "{count} active sessions: {labels}", { count: peers.length, labels });
    }
    default: return null;
  }
}
