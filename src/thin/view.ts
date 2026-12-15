import { tr } from "./i18n.js";

export const ANSI = Object.freeze({ dim: "\x1b[2m", red: "\x1b[31m", yellow: "\x1b[33m", cyan: "\x1b[36m", bold: "\x1b[1m", reset: "\x1b[0m" });

const SUMMARY_KEYS = ["command", "path", "file_path", "pattern", "query", "url", "tool", "name", "task"] as const;

export function clipLine(text: string, width: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > width ? flat.slice(0, Math.max(0, width - 1)) + "\u2026" : flat;
}

export function toolSummary(input: Readonly<Record<string, unknown>>, width: number): string {
  const key = SUMMARY_KEYS.find((candidate) => typeof input[candidate] === "string" && input[candidate] !== "");
  return clipLine(key ? String(input[key]) : JSON.stringify(input), width);
}

export function firstLine(output: string): string {
  return output.split("\n").find((line) => line.trim() !== "")?.trim() ?? "";
}

type Event = Readonly<Record<string, unknown>> & { readonly type?: unknown };

const objectOrEmpty = (value: unknown): Readonly<Record<string, unknown>> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

export class ThinRenderer {
  private lineStart = true;
  private readonly names = new Map<string, string>();

  constructor(private readonly width: () => number) {}

  private line(text: string): string {
    const prefix = this.lineStart ? "" : "\n";
    this.lineStart = true;
    return prefix + text + "\n";
  }

  get atLineStart(): boolean {
    return this.lineStart;
  }

  finishLine(): string {
    return this.lineStart ? "" : this.line("").slice(0, -1);
  }

  render(event: Event): string {
    const columns = Math.max(20, this.width());
    switch (event.type) {
      case "opened":
        return this.line(`${ANSI.bold}Talos${ANSI.reset} ${ANSI.dim}${tr("leggero \u00b7 {model} \u00b7 {cwd}", "thin \u00b7 {model} \u00b7 {cwd}", { model: String(event["model"] ?? ""), cwd: String(event["cwd"] ?? "") })}${ANSI.reset}`);
      case "text": {
        const delta = String(event["delta"] ?? "");
        if (!delta) return "";
        this.lineStart = delta.endsWith("\n");
        return delta;
      }
      case "tool_call": {
        const call = objectOrEmpty(event["call"]);
        const name = String(call["name"] ?? "?");
        this.names.set(String(call["id"] ?? ""), name);
        const indent = event["parentId"] ? "  " : "";
        return this.line(`${indent}${ANSI.cyan}\u25cf ${name}${ANSI.reset} ${ANSI.dim}${toolSummary(objectOrEmpty(call["input"]), columns - name.length - indent.length - 3)}${ANSI.reset}`);
      }
      case "tool_result": {
        const result = objectOrEmpty(event["result"]);
        const failed = result["isError"] === true;
        const summary = firstLine(String(result["output"] ?? "")) || tr("fatto", "done");
        const indent = event["parentId"] ? "    " : "  ";
        return this.line(`${indent}${failed ? ANSI.red : ANSI.dim}\u23bf ${clipLine(summary, columns - indent.length - 2)}${ANSI.reset}`);
      }
      case "error":
        return event["code"] === "RPC_ABORTED" ? "" : this.line(`${ANSI.red}${tr("Errore: {message}", "Error: {message}", { message: String(event["message"] ?? "") })}${ANSI.reset}`);
      case "queued":
        return this.line(`${ANSI.dim}${tr("In coda (posizione {position})", "Queued (position {position})", { position: String(event["position"] ?? "") })}${ANSI.reset}`);
      case "aborted":
        return this.line(`${ANSI.yellow}${tr("Interrotto.", "Interrupted.")}${ANSI.reset}`);
      case "ui_notify": {
        const color = event["level"] === "error" ? ANSI.red : event["level"] === "warn" ? ANSI.yellow : ANSI.dim;
        return this.line(`${color}${String(event["message"] ?? "")}${ANSI.reset}`);
      }
      default:
        return "";
    }
  }
}

export type ThinAsk =
  | { readonly kind: "permission"; readonly requestId: string; readonly title: string; readonly detail: string }
  | { readonly kind: "confirm"; readonly requestId: string; readonly title: string; readonly detail: string }
  | { readonly kind: "select"; readonly requestId: string; readonly title: string; readonly items: readonly string[] }
  | { readonly kind: "input"; readonly requestId: string; readonly title: string };

export function askFromEvent(event: Event): ThinAsk | null {
  const requestId = typeof event["requestId"] === "string" ? event["requestId"] : "";
  if (!requestId) return null;
  if (event.type === "permission_request") return { kind: "permission", requestId, title: String(event["action"] ?? ""), detail: String(event["detail"] ?? "") };
  if (event.type !== "ui_request") return null;
  const title = String(event["title"] ?? "");
  if (event["kind"] === "confirm") return { kind: "confirm", requestId, title, detail: String(event["message"] ?? "") };
  if (event["kind"] === "select" && Array.isArray(event["items"])) return { kind: "select", requestId, title, items: event["items"].map(String) };
  if (event["kind"] === "input") return { kind: "input", requestId, title };
  return null;
}

export function askQuestion(ask: ThinAsk, width: number): { readonly text: string; readonly prompt: string } {
  const detail = (value: string) => value.split("\n").slice(0, 8).map((line) => `  ${ANSI.dim}${clipLine(line, width - 2)}${ANSI.reset}`).join("\n");
  switch (ask.kind) {
    case "permission":
      return { text: `${ANSI.yellow}${tr("Permesso richiesto: {action}", "Permission required: {action}", { action: ask.title })}${ANSI.reset}\n${detail(ask.detail)}\n`, prompt: tr("Consentire? [s/n] ", "Allow? [y/n] ") };
    case "confirm":
      return { text: `${ANSI.yellow}${ask.title}${ANSI.reset}\n${detail(ask.detail)}\n`, prompt: tr("Confermi? [s/n] ", "Confirm? [y/n] ") };
    case "select":
      return { text: `${ANSI.yellow}${ask.title}${ANSI.reset}\n${ask.items.map((item, index) => `  ${index + 1}. ${clipLine(item, width - 6)}`).join("\n")}\n`, prompt: tr("Scegli un numero: ", "Choose a number: ") };
    case "input":
      return { text: `${ANSI.yellow}${ask.title}${ANSI.reset}\n`, prompt: "? " };
  }
}

const YES = /^(s|si|s\u00ec|y|yes|j|ja)$/i;

export function askAnswer(ask: ThinAsk, line: string): { readonly type: "permission"; readonly requestId: string; readonly allow: boolean } | { readonly type: "ui_response"; readonly requestId: string; readonly value: unknown } {
  const text = line.trim();
  switch (ask.kind) {
    case "permission":
      return { type: "permission", requestId: ask.requestId, allow: YES.test(text) };
    case "confirm":
      return { type: "ui_response", requestId: ask.requestId, value: YES.test(text) };
    case "select": {
      const chosen = /^\d+$/.test(text) ? Number(text) - 1 : -1;
      return { type: "ui_response", requestId: ask.requestId, value: chosen >= 0 && chosen < ask.items.length ? chosen : null };
    }
    case "input":
      return { type: "ui_response", requestId: ask.requestId, value: line };
  }
}

export function cancelAnswer(ask: ThinAsk): ReturnType<typeof askAnswer> {
  return ask.kind === "permission" ? { type: "permission", requestId: ask.requestId, allow: false } : { type: "ui_response", requestId: ask.requestId, value: null };
}
