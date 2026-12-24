import type { ToolCallPart } from "../core/types.js";
import { tr } from "./i18n.js";
import { fitLine, oneLine, terminalWidth } from "./terminal-text.js";

export type DiscoveryState = "read" | "failed" | "partial";

export function discoveryMissing(output: unknown): readonly string[] | null {
  if (typeof output !== "string" || output.length > 256_000) return null;
  try {
    const result = JSON.parse(output) as Record<string, unknown>;
    if (result?.status !== "partial" || !Array.isArray(result.contracts) || !result.contracts.length) return null;
    const missing = [result.unknown_capabilities, result.unavailable_tools].flatMap(value => Array.isArray(value) ? value.map(String) : []);
    return missing.length ? missing : null;
  } catch { return null; }
}

export function discoverySubject(input: Readonly<Record<string, unknown>>): string {
  const listed = [input["capabilities"], input["names"]].flatMap(value => Array.isArray(value) ? value.map(String) : []);
  if (listed.length) return listed.join(", ");
  if (typeof input["namespace"] === "string" && input["namespace"]) return input["namespace"];
  return "";
}

function discoveryArea(name: string): string {
  const family = /^[a-z]+/.exec(name)?.[0] ?? "";
  if (/^(?:read_file|write_file|edit_file|list_dir|grep|glob|files)$/.test(name) || family === "files") return tr("file", "files");
  if (/^(?:bash|bash_output|monitor|wait|process_\w+)$/.test(name) || family === "process") return tr("comandi", "commands");
  if (family === "gobidgroup" || family === "plan") return tr("attività", "tasks");
  if (family === "recall" || family === "memory") return tr("memoria", "memory");
  switch (family) {
    case "web": return tr("web", "web");
    case "image": case "mermaid": case "view": return tr("immagini", "images");
    case "computer": return tr("computer", "computer");
    case "browser": return tr("browser", "browser");
    case "skill": case "skills": return "skill";
    case "plugins": case "mcp": case "hooks": case "market": return tr("estensioni", "extensions");
    case "team": case "agent": case "send": return tr("team", "team");
    case "vault": return tr("segreti", "secrets");
    case "ask": case "user": return tr("domande", "questions");
    case "workspace": case "session": case "branches": return tr("sessioni", "sessions");
    case "workflow": case "automation": return "workflow";
    case "code": case "architecture": case "file": return tr("codice", "code");
    case "output": return tr("risultati", "results");
    default: return "";
  }
}

export function discoveryNoticeText(call: Pick<ToolCallPart, "input">, state: DiscoveryState = "read", missing: readonly string[] = []): string {
  const absent = new Set(missing), requested = oneLine(discoverySubject(call.input)).split(", ").filter(name => name && !(state === "partial" && absent.has(name)));
  const areas = [...new Set(requested.map(discoveryArea).filter(Boolean))];
  const title = state === "failed" ? tr("Lettura degli strumenti non riuscita", "Could not read the tools") : tr("Prepara gli strumenti", "Getting the tools ready");
  const text = areas.length ? title + " · " + areas.join(", ") : title;
  return state === "partial" && missing.length ? text + " · " + tr("alcuni non disponibili", "some are not available") : text;
}

export function discoveryNotice(call: Pick<ToolCallPart, "input">, width: number, paint: (text: string) => string,
  state: DiscoveryState = "read", missing: readonly string[] = []): string {
  const room = Math.max(1, width - 2);
  const text = fitLine(discoveryNoticeText(call, state, missing), room);
  const pad = Math.max(0, Math.floor((room - terminalWidth(text)) / 2));
  return " ".repeat(pad + 1) + paint(text);
}
