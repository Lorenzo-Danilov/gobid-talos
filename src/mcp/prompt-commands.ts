import { randomUUID } from "node:crypto";
import { invokeToolCall } from "../core/tool-executor.js";
import type { ToolContext } from "../core/types.js";
import { expandMcpSkill } from "./skill-catalog.js";

export interface McpPromptCommand {
  readonly server: string;
  readonly name: string;
  readonly description: string;
  readonly arguments: readonly { readonly name: string; readonly required: boolean }[];
  readonly skill?: string;
}
export interface McpPromptRequest { readonly server: string; readonly name: string; readonly arguments: Readonly<Record<string, string>>; readonly skill?: string; readonly text?: string }
export function normalizePromptCatalog(server: string, rows: readonly Record<string, unknown>[]): readonly McpPromptCommand[] {
  const names = new Set<string>();
  return Object.freeze(rows.map(row => {
    if (typeof row["name"] !== "string" || !/^[^\s/\x00-\x1f]{1,200}$/.test(row["name"]) || names.has(row["name"])) throw new Error("Nome prompt MCP non valido o duplicato");
    names.add(row["name"]);
    const args = row["arguments"] ?? []; if (!Array.isArray(args) || args.length > 32) throw new Error("Argomenti prompt MCP non validi");
    const keys = new Set<string>();
    const parameters = args.map((value: unknown) => {
      const item = value as Record<string, unknown>;
      if (!item || typeof item !== "object" || typeof item["name"] !== "string" || !item["name"] || item["name"].length > 100 || keys.has(item["name"]) || /[\x00-\x1f]/.test(item["name"]) || item["required"] !== undefined && typeof item["required"] !== "boolean") throw new Error("Argomento prompt MCP non valido o duplicato");
      keys.add(item["name"]); return Object.freeze({ name: item["name"], required: item["required"] === true });
    });
    return Object.freeze({ server, name: row["name"], description: typeof row["description"] === "string" ? row["description"].slice(0, 4000) : "MCP prompt", arguments: Object.freeze(parameters) });
  }));
}
export function promptCommandName(prompt: McpPromptCommand): string { return `${prompt.server}:${prompt.name}`; }
export function findPromptCommand(prompts: readonly McpPromptCommand[], command: string): McpPromptCommand | undefined {
  const matches = prompts.filter(prompt => command === promptCommandName(prompt) || command === `mcp__${prompt.server.replace(/[^A-Za-z0-9_-]/g, "_")}__${prompt.name}`);
  if (!matches.length) return;
  if (matches.length !== 1) throw new Error("Alias prompt MCP ambiguo: usa il nome server:prompt completo");
  return matches[0]!;
}
export function resolvePromptCommand(prompts: readonly McpPromptCommand[], command: string, rawArgs: string): McpPromptRequest | undefined {
  const prompt = findPromptCommand(prompts, command); if (!prompt) return;
  if (prompt.skill) return { server: prompt.server, name: prompt.name, arguments: {}, skill: prompt.skill, ...(rawArgs.trim() ? { text: rawArgs.trim() } : {}) };
  const values = rawArgs.trim() ? rawArgs.trim().split(/\s+/) : [];
  if (values.length > prompt.arguments.length) throw new Error("Troppi argomenti per il prompt MCP");
  const args = Object.fromEntries(prompt.arguments.flatMap((argument, index) => {
    const value = values[index]; if (value === undefined && argument.required) throw new Error("Argomento prompt MCP richiesto: " + argument.name);
    return value === undefined ? [] : [[argument.name, value]];
  }));
  return { server: prompt.server, name: prompt.name, arguments: args };
}
export async function expandMcpPrompt(request: McpPromptRequest, ctx: ToolContext): Promise<string> {
  if (request.skill) return expandMcpSkill({ server: request.server, skill: request.skill, text: request.text }, ctx);
  const result = await invokeToolCall({ type: "tool_call", id: randomUUID(), name: "mcp_get_prompt", input: { ...request } }, ctx);
  if (result.isError) throw new Error("Prompt MCP non disponibile: " + result.output.slice(0, 2000));
  if (Buffer.byteLength(result.output, "utf8") > 128000) throw new Error("Prompt MCP oltre 128 KiB");
  const envelope = result.structuredContent ?? JSON.parse(result.output) as Record<string, unknown>;
  if (envelope["server"] !== request.server) throw new Error("Il server del prompt MCP è cambiato");
  const data = envelope["data"] as Record<string, unknown>, messages = data?.["messages"];
  if (!Array.isArray(messages) || !messages.length || messages.length > 100) throw new Error("Messaggi del prompt MCP non validi");
  return messages.map((value: unknown) => {
    const message = value as Record<string, unknown>, content = message?.["content"] as Record<string, unknown>;
    if (!message || !["user", "assistant"].includes(String(message["role"])) || content?.["type"] !== "text" || typeof content["text"] !== "string") throw new Error("Questo prompt MCP richiede contenuti non testuali non ancora supportati");
    return messages.length === 1 ? content["text"] : `## MCP ${message["role"]}\n${content["text"]}`;
  }).join("\n\n");
}
