import type { ToolCallPart } from "../core/types.js";
import { tr } from "./i18n.js";
import { oneLine } from "./terminal-text.js";
import { workflowToolArg, workflowToolSummary } from "./workflow-tool-presentation.js";

type Input = Readonly<Record<string, unknown>>;

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

function clean(value: unknown, max: number): string {
  const text = oneLine(typeof value === "string" ? value : "").replace(CONTROL, "").trim();
  return text.length <= max ? text : text.slice(0, max - 1) + "…";
}

function site(url: unknown): string {
  const text = typeof url === "string" ? url : "";
  try {
    const parsed = new URL(text);
    return clean(parsed.host + (parsed.pathname === "/" ? "" : parsed.pathname), 70);
  } catch { return clean(text, 70); }
}

function parsed(output: string): Input | null {
  if (output.length > 512_000) return null;
  try {
    const value = JSON.parse(output) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value as Input : null;
  } catch { return null; }
}

function shortId(value: unknown): string {
  const text = clean(value, 64);
  return text.length > 8 ? text.slice(0, 8) : text;
}

function joined(parts: readonly string[]): string {
  return parts.filter(Boolean).join(" · ");
}

const READABLE = new Set(["browser_open", "browser_read", "browser_click", "browser_type", "browser_screenshot", "browser_close", "workspace_sessions", "process_stop", "gobidgroup_status"]);

function planSummary(value: Input | null): string | null {
  const summary = value?.["summary"];
  if (!summary || typeof summary !== "object") return null;
  const counts = summary as Input;
  const count = (key: string): number => typeof counts[key] === "number" ? counts[key] as number : 0;
  const total = count("total");
  if (!total) return tr("Nessun piano attivo", "No active plan");
  if (counts["all_tasks_completed"] === true) return tr("Tutte le {count} attivita' completate", "All {count} tasks completed", { count: total });
  const parts = [tr("{count} attivita'", "{count} tasks", { count: total })];
  if (count("running")) parts.push(tr("{count} in corso", "{count} in progress", { count: count("running") }));
  if (count("pending")) parts.push(tr("{count} da fare", "{count} to do", { count: count("pending") }));
  if (count("completed")) parts.push(tr("{count} completate", "{count} completed", { count: count("completed") }));
  if (count("failed")) parts.push(tr("{count} fallite", "{count} failed", { count: count("failed") }));
  return joined(parts);
}

function shellState(status: string): string {
  switch (status) {
    case "done": return tr("conclusa", "finished");
    case "failed": return tr("fallita", "failed");
    case "killed": return tr("interrotta", "stopped");
    default: return clean(status, 16);
  }
}

function stopSummary(output: string): string | null {
  const stopped = /^terminato (\S+)$/.exec(output);
  if (stopped) return tr("Shell {id} interrotta", "Shell {id} stopped", { id: clean(stopped[1], 24) });
  const already = /^(\S+) is already (\w+)\.$/.exec(output);
  if (!already) return null;
  const status = shellState(already[2]!);
  return tr("Shell {id} gia' {status}, nulla da fare", "Shell {id} already {status}, nothing to do", { id: clean(already[1], 24), status });
}

export function readableToolLabel(name: string): string | null {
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

export function readableToolArg(call: Pick<ToolCallPart, "name" | "input">): string | null {
  const input = call.input;
  const page = clean(input["pageId"], 24);
  switch (call.name) {
    case "browser_open": return joined([site(input["url"]), input["forceNew"] === true ? tr("nuova pagina", "new page") : ""]);
    case "browser_read": case "browser_close": return page;
    case "browser_click": return joined([clean(input["element"], 40) || clean(input["ref"], 24), page]);
    case "browser_type": {
      const key = clean(input["key"], 24);
      return joined([key ? tr("tasto {key}", "key {key}", { key }) : tr("compila {ref}", "fill {ref}", { ref: clean(input["ref"], 24) }), page]);
    }
    case "browser_screenshot": {
      const width = input["width"], height = input["height"];
      return joined([page, typeof width === "number" && typeof height === "number" ? `${width}×${height}` : ""]);
    }
    case "process_stop": return clean(input["id"], 24);
    case "workflow": return workflowToolArg(input);
    case "gobidgroup_status": {
      const group = clean(input["group"] ?? input["castle"], 40), task = clean(input["task"], 12);
      if (group) return task ? `${group}/${task.toUpperCase()}` : group;
      return input["include_completed"] === true ? tr("intero piano, anche completate", "whole plan, including completed") : tr("intero piano", "whole plan");
    }
    case "workspace_sessions":
      return input["action"] === "send"
        ? joined([tr("messaggio a {to}", "message to {to}", { to: shortId(input["to"]) }), clean(input["message"], 50)])
        : tr("elenco sessioni attive", "list active sessions");
    default: return null;
  }
}

function peerLabels(peers: readonly unknown[]): string {
  return peers.map(peer => {
    const value = peer && typeof peer === "object" ? peer as Input : {};
    return clean(value["label"], 40) || shortId(value["id"]);
  }).filter(Boolean).join(", ");
}

function innerCall(call: Pick<ToolCallPart, "name" | "input">): Pick<ToolCallPart, "name" | "input"> {
  if (call.name !== "execute" || call.input["mode"] !== "call" || typeof call.input["tool"] !== "string") return call;
  const args = call.input["args"];
  return { name: call.input["tool"], input: args && typeof args === "object" && !Array.isArray(args) ? args as Input : {} };
}

export function readableToolSummary(wrapped: Pick<ToolCallPart, "name" | "input"> | undefined, output: string): string | null {
  const call = wrapped && innerCall(wrapped);
  if (call?.name === "workflow") return workflowToolSummary(call.input, output);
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
      return joined([clean(value["title"], 60) || site(value["url"]), elements === undefined ? "" : tr("{count} elementi", "{count} elements", { count: elements })]);
    }
    case "browser_click": case "browser_type":
      return value?.["status"] === "done" ? joined([tr("Fatto", "Done"), site(value["url"])]) : null;
    case "browser_screenshot": {
      const shot = /^Browser screenshot (\S+)(?: \((\d+)x(\d+)\))?/.exec(output.trim());
      if (!shot) return null;
      return joined([tr("Immagine della pagina {id}", "Page image {id}", { id: clean(shot[1], 24) }), shot[2] ? `${shot[2]}×${shot[3]}` : ""]);
    }
    case "browser_close": return value?.["status"] === "closed" ? tr("Pagina chiusa", "Page closed") : null;
    case "process_stop": return stopSummary(output.trim());
    case "gobidgroup_status": return planSummary(value);
    case "workspace_sessions": {
      if (!value) return null;
      if (value["status"] === "queued") return tr("Messaggio in coda per {to}", "Message queued for {to}", { to: shortId(value["to"]) });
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
