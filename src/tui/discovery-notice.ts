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

export function discoveryNoticeText(call: Pick<ToolCallPart, "input">, state: DiscoveryState = "read", missing: readonly string[] = []): string {
  const absent = new Set(missing);
  const requested = discoverySubject(call.input);
  const subject = oneLine(state === "partial" ? requested.split(", ").filter(name => !absent.has(name)).join(", ") : requested);
  const title = state === "failed" ? tr("Lettura degli strumenti non riuscita", "Could not read the tools")
    : tr("Il modello ha letto gli strumenti", "The model read the tools");
  const read = subject ? title + " · " + subject : title;
  return state === "partial" && missing.length
    ? read + " · " + tr("non disponibili: {names}", "not available: {names}", { names: oneLine(missing.join(", ")) })
    : read;
}

export function discoveryNotice(call: Pick<ToolCallPart, "input">, width: number, paint: (text: string) => string,
  state: DiscoveryState = "read", missing: readonly string[] = []): string {
  const room = Math.max(1, width - 2);
  const text = fitLine(discoveryNoticeText(call, state, missing), room);
  const pad = Math.max(0, Math.floor((room - terminalWidth(text)) / 2));
  return " ".repeat(pad + 1) + paint(text);
}
