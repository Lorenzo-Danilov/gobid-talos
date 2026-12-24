import { backgroundManager } from "../core/background.js";
import { redactSecrets } from "../core/secrets.js";
import type { ToolCallPart } from "../core/types.js";
import { commandPhrase } from "./command-title.js";
import { oneLine, plainText } from "./terminal-text.js";

export type ProcessTitleScope = "live" | "replay";

const MAX_TITLES = 400;
const MAX_LENGTH = 200;
const known: Readonly<Record<ProcessTitleScope, Map<string, string>>> = { live: new Map(), replay: new Map() };
const pinned = new Map<string, string>();

function store(map: Map<string, string>, key: string, value: string): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_TITLES) map.delete(map.keys().next().value!);
}

function readable(text: string): string {
  return oneLine(redactSecrets(plainText(text))).trim().slice(0, MAX_LENGTH);
}

function shellInput(call: Pick<ToolCallPart, "name" | "input">): Readonly<Record<string, unknown>> {
  const args = call.input["args"];
  return call.name !== "bash" && args && typeof args === "object" && !Array.isArray(args)
    ? args as Readonly<Record<string, unknown>> : call.input;
}

export function rememberProcess(id: string, call: Pick<ToolCallPart, "name" | "input">, scope: ProcessTitleScope = "live"): void {
  const input = shellInput(call);
  const command = typeof input["command"] === "string" ? input["command"] : "";
  const title = readable(commandPhrase(command, input["description"]) ?? command);
  if (title) store(known[scope], id, title);
}

export function processTitle(id: string, scope: ProcessTitleScope = "live"): string | undefined {
  if (scope === "replay") return known.replay.get(id);
  const task = backgroundManager.get(id);
  return known.live.get(id) ?? (task ? readable(commandPhrase(task.command, task.description) ?? task.command) : undefined) ?? known.replay.get(id);
}

export function processCallTitle(call: Pick<ToolCallPart, "name" | "input"> & { readonly id?: string }, scope: ProcessTitleScope = "live"): string | undefined {
  const id = shellInput(call)["id"];
  if (typeof id !== "string" || !id.trim()) return undefined;
  const key = call.id ? `${call.id}:${id.trim()}` : "";
  const title = (key && pinned.get(key)) || processTitle(id.trim(), scope);
  if (key && title) store(pinned, key, title);
  return title;
}
