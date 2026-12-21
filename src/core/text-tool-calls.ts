import type { ToolCallPart } from "./types.js";

const INVOKE = /<(?:antml:)?invoke\s+name="([^"]+)"\s*>([\s\S]*?)<\/(?:antml:)?invoke>/g;
const PARAMETER = /<(?:antml:)?parameter\s+name="([^"]+)"\s*>([\s\S]*?)<\/(?:antml:)?parameter>/g;
const WRAPPER = /<\/?(?:antml:)?function_calls>/g;

export interface RecoveredToolCalls {
  readonly calls: ToolCallPart[];
  readonly cleaned: string;
}

function coerceParam(raw: string): unknown {
  const value = raw.trim();
  if (/^(\[|\{|-?\d|true$|false$|null$)/.test(value)) {
    try { return JSON.parse(value); } catch { }
  }
  return raw.replace(/^\n/, "").replace(/\n$/, "");
}

function quotedAsExample(before: string): boolean {
  const fences = before.match(/^\s*(?:```|~~~)/gm)?.length ?? 0;
  const inlineTicks = (before.split("\n").at(-1) ?? "").match(/`/g)?.length ?? 0;
  return fences % 2 === 1 || inlineTicks % 2 === 1;
}

export function parseTextToolCalls(text: string, turn: number, known: (name: string) => boolean = () => true): RecoveredToolCalls {
  const untouched = { calls: [], cleaned: text };
  const matches = [...text.matchAll(INVOKE)];
  if (!matches.length) return untouched;
  const before = text.slice(0, matches[0]!.index);
  const rest = text.slice(matches[0]!.index).replace(INVOKE, "").replace(WRAPPER, "");
  if (quotedAsExample(before) || rest.trim() || matches.some(match => !known(match[1]!))) return untouched;
  const calls = matches.map((match, index): ToolCallPart => ({
    type: "tool_call", id: `txt-${turn}-${index}`, name: match[1]!,
    input: Object.fromEntries([...match[2]!.matchAll(PARAMETER)].map(parameter => [parameter[1]!, coerceParam(parameter[2]!)])),
  }));
  return { calls, cleaned: before.replace(WRAPPER, "").replace(/^\s*call\s*$/gm, "").trim() };
}
