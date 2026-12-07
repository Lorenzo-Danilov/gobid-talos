import type { ToolCallPart } from "../core/types.js";
import { tr } from "./i18n.js";
import { fitLine, oneLine, terminalWidth } from "./terminal-text.js";

export type DiscoveryState = "read" | "failed";

export function discoverySubject(input: Readonly<Record<string, unknown>>): string {
  const listed = [input["capabilities"], input["names"]].flatMap(value => Array.isArray(value) ? value.map(String) : []);
  if (listed.length) return listed.join(", ");
  if (typeof input["namespace"] === "string" && input["namespace"]) return input["namespace"];
  return "";
}

export function discoveryNoticeText(call: Pick<ToolCallPart, "input">, state: DiscoveryState = "read"): string {
  const subject = oneLine(discoverySubject(call.input));
  const title = state === "failed" ? tr("Lettura degli strumenti non riuscita", "Could not read the tools")
    : tr("Il modello ha letto gli strumenti", "The model read the tools");
  return subject ? title + " · " + subject : title;
}

export function discoveryNotice(call: Pick<ToolCallPart, "input">, width: number, paint: (text: string) => string,
  state: DiscoveryState = "read"): string {
  const room = Math.max(1, width - 2);
  const text = fitLine(discoveryNoticeText(call, state), room);
  const pad = Math.max(0, Math.floor((room - terminalWidth(text)) / 2));
  return " ".repeat(pad + 1) + paint(text);
}
