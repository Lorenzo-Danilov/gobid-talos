import { resolve } from "node:path";
import { effectiveToolInput, effectiveToolName } from "./effort.js";
import { WHOLE_WORKSPACE, type ToolResource } from "./tool-scheduler.js";
import type { RegisteredTool, ToolCallPart } from "./types.js";

type Lookup = (name: string) => RegisteredTool | undefined;

export function runsConcurrently(call: ToolCallPart, lookup: Lookup): boolean {
  const tool = lookup(effectiveToolName(call.name, call.input));
  if (!tool) return false;
  if (tool.concurrent) {
    const input = effectiveToolInput(call.name, call.input);
    return input !== undefined && tool.concurrent(input);
  }
  return tool.execution === "parallel" || tool.execution === "per-file";
}

export function toolResource(call: ToolCallPart, lookup: Lookup, cwd: string): ToolResource {
  const name = effectiveToolName(call.name, call.input), write = lookup(name)?.execution === "per-file";
  const raw = effectiveToolInput(call.name, call.input)?.["path"];
  const path = typeof raw === "string" ? raw.trim() : "";
  return { key: path && (write || name === "read_file") ? resolve(cwd, path) : WHOLE_WORKSPACE, write };
}
