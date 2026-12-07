import type { ToolResultPart } from "../core/types.js";
import { normalizeMcpToolResult, textFromMcpToolResult } from "../mcp/protocol.js";
import { outputSchemaError } from "../core/structured-output.js";
import { hookToolContext } from "./tool-context.js";
import { normalizedToolMedia } from "../core/tool-result-media.js";

export function rewriteToolOutput(name: string, original: ToolResultPart, value: unknown, mcpOnly: boolean): ToolResultPart | undefined {
  const mcp = /^mcp__/.test(name) || /^[\w-]+\.[\w.-]+$/.test(name);
  if (mcpOnly && !mcp) return;
  let replacement: unknown = value;
  if (!mcp) {
    const schema = hookToolContext.getStore()?.tools?.get(name)?.outputSchema;
    if (schema) {
      if (outputSchemaError(schema, value)) return;
      replacement = { structuredContent: value, output: JSON.stringify(value) };
    } else if (name === "bash" && value && typeof value === "object" && !Array.isArray(value)) {
      const data = value as Record<string, unknown>;
      if (typeof data["stdout"] !== "string" || typeof data["stderr"] !== "string" || typeof data["interrupted"] !== "boolean" || typeof data["isImage"] !== "boolean" || data["isImage"] === true) return;
      if (Object.keys(data).some(key => !["stdout", "stderr", "interrupted", "isImage"].includes(key))) return;
      replacement = [data["stdout"], data["stderr"]].filter(Boolean).join("\n");
    } else if (typeof value !== "string") return;
  } else if (!value || typeof value !== "object" || Array.isArray(value)) {
    if (value === undefined) return;
    replacement = typeof value === "string" ? value : JSON.stringify(value);
  } else if (!["content", "structuredContent", "output", "media"].some(key => Object.hasOwn(value, key))) replacement = { structuredContent: value, output: JSON.stringify(value) };
  const normalized = normalizeMcpToolResult(replacement);
  const media = normalizedToolMedia(normalized.content);
  return { type: "tool_result", callId: original.callId, isError: original.isError,
    output: textFromMcpToolResult(normalized), content: normalized.content,
    ...(normalized.structuredContent ? { structuredContent: normalized.structuredContent } : {}),
    ...(media ? { media } : {}),
    _meta: { ...original._meta, talosHookReplacedOutput: true } };
}
