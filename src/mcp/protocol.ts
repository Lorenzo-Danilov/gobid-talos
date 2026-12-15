export const MCP_PROTOCOL_VERSION = "2026-07-28";
export const MCP_UI_EXTENSION_ID = "io.modelcontextprotocol/ui";
export const MCP_APP_MIME_TYPE = "text/html;profile=mcp-app";

export type JsonSchema = Readonly<Record<string, unknown>>;
export type McpMeta = Readonly<Record<string, unknown>>;

export interface McpToolAnnotations {
  readonly title?: string;
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
  readonly [key: string]: unknown;
}

export interface McpToolDefinition {
  readonly name: string;
  readonly title?: string;
  readonly description?: string;
  readonly inputSchema: JsonSchema;
  readonly outputSchema?: JsonSchema;
  readonly annotations?: McpToolAnnotations;
  readonly _meta?: McpMeta;
}

export interface McpTextContent {
  readonly type: "text";
  readonly text: string;
  readonly annotations?: Readonly<Record<string, unknown>>;
  readonly _meta?: McpMeta;
}

export interface McpImageContent {
  readonly type: "image";
  readonly data: string;
  readonly mimeType: string;
  readonly annotations?: Readonly<Record<string, unknown>>;
  readonly _meta?: McpMeta;
}

export interface McpAudioContent {
  readonly type: "audio";
  readonly data: string;
  readonly mimeType: string;
  readonly annotations?: Readonly<Record<string, unknown>>;
  readonly _meta?: McpMeta;
}

export interface McpResourceLinkContent {
  readonly type: "resource_link";
  readonly name: string;
  readonly uri: string;
  readonly title?: string;
  readonly description?: string;
  readonly mimeType?: string;
  readonly size?: number;
  readonly annotations?: Readonly<Record<string, unknown>>;
  readonly _meta?: McpMeta;
}

export interface McpEmbeddedResourceContent {
  readonly type: "resource";
  readonly resource: Readonly<Record<string, unknown>>;
  readonly annotations?: Readonly<Record<string, unknown>>;
  readonly _meta?: McpMeta;
}

export type McpContentBlock =
  | McpTextContent
  | McpImageContent
  | McpAudioContent
  | McpResourceLinkContent
  | McpEmbeddedResourceContent;

export interface McpCallToolResult {
  readonly content: readonly McpContentBlock[];
  readonly structuredContent?: Readonly<Record<string, unknown>>;
  readonly _meta?: McpMeta;
  readonly isError?: boolean;
}

export interface McpAppUiMeta {
  readonly resourceUri?: string;
  readonly visibility?: readonly ("model" | "app")[];
  readonly [key: string]: unknown;
}

function recordOrUndefined(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Readonly<Record<string, unknown>>
    : undefined;
}

export function mcpAppUiMeta(meta: McpMeta | undefined): McpAppUiMeta | undefined {
  return recordOrUndefined(meta?.["ui"]) as McpAppUiMeta | undefined;
}

export function isToolVisibleToModel(meta: McpMeta | undefined): boolean {
  const visibility = mcpAppUiMeta(meta)?.visibility;
  return !visibility?.length || visibility.includes("model");
}

export function supportsMcpApps(capabilities: unknown): boolean {
  const caps = recordOrUndefined(capabilities);
  const extensions = recordOrUndefined(caps?.["extensions"]);
  const ui = recordOrUndefined(extensions?.[MCP_UI_EXTENSION_ID]);
  const mimeTypes = ui?.["mimeTypes"];
  return Array.isArray(mimeTypes) && mimeTypes.includes(MCP_APP_MIME_TYPE);
}

export function toolInputSchema(tool: {
  readonly inputSchema?: JsonSchema;
  readonly schema?: JsonSchema;
}): JsonSchema {
  return tool.inputSchema ?? tool.schema ?? { type: "object", properties: {} };
}

export function textFromMcpToolResult(result: McpCallToolResult): string {
  const text = result.content
    .filter((part): part is McpTextContent => part.type === "text")
    .map((part) => part.text)
    .join("\n")
    .trim();
  if (text) return text;
  if (result.structuredContent) {
    try {
      return JSON.stringify(result.structuredContent);
    } catch {
      return "Risultato strutturato prodotto dal tool.";
    }
  }
  if (result.content.some((part) => part.type === "image")) return "Immagine prodotta dal tool.";
  if (result.content.some((part) => part.type === "audio")) return "Audio prodotto dal tool.";
  return "Tool completato senza output testuale.";
}

function normalizedContent(value: unknown): readonly McpContentBlock[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): McpContentBlock[] => {
    const part = recordOrUndefined(item);
    if (!part) return [];
    const type = String(part["type"] ?? "");
    if (type === "text") return [{ ...part, type, text: String(part["text"] ?? "") } as McpTextContent];
    if (type === "image" || type === "audio") {
      const data = String(part["data"] ?? "");
      const mimeType = String(part["mimeType"] ?? part["mime"] ?? "");
      if (!data || !mimeType) return [];
      return [{ ...part, type, data, mimeType } as McpImageContent | McpAudioContent];
    }
    if (type === "resource_link") {
      const uri = String(part["uri"] ?? "");
      if (!uri) return [];
      return [{ ...part, type, uri, name: String(part["name"] ?? uri) } as McpResourceLinkContent];
    }
    if (type === "resource" && recordOrUndefined(part["resource"])) {
      return [{ ...part, type, resource: recordOrUndefined(part["resource"])! } as McpEmbeddedResourceContent];
    }
    return [];
  });
}

export function normalizeMcpToolResult(value: unknown, defaultIsError = false): McpCallToolResult {
  if (typeof value === "string") {
    return { content: [{ type: "text", text: value }], ...(defaultIsError ? { isError: true } : {}) };
  }
  const raw = recordOrUndefined(value) ?? {};
  const structuredContent = recordOrUndefined(raw["structuredContent"]);
  const meta = recordOrUndefined(raw["_meta"]);
  const explicitContent = normalizedContent(raw["content"]);
  const output = raw["output"] === undefined ? "" : String(raw["output"]);
  const media = Array.isArray(raw["media"])
    ? raw["media"].flatMap((item): McpImageContent[] => {
        const image = recordOrUndefined(item);
        const data = String(image?.["data"] ?? "");
        const mimeType = String(image?.["mimeType"] ?? image?.["mime"] ?? "");
        return data && mimeType ? [{ type: "image", data, mimeType }] : [];
      })
    : [];
  const fallback = output
    ? [{ type: "text" as const, text: output }]
    : structuredContent
      ? [{ type: "text" as const, text: JSON.stringify(structuredContent) }]
      : [];
  const content = explicitContent.length ? explicitContent : [...fallback, ...media];
  return {
    content: content.length ? content : [{ type: "text", text: "Tool completato senza output testuale." }],
    ...(structuredContent ? { structuredContent } : {}),
    ...(meta ? { _meta: meta } : {}),
    ...((raw["isError"] === true || defaultIsError) ? { isError: true } : {}),
  };
}

export function toolDefinitionForCapabilities<T extends McpToolDefinition>(
  tool: T,
  capabilities: unknown,
): T {
  if (supportsMcpApps(capabilities) || !mcpAppUiMeta(tool._meta)) return tool;
  const { ui: _ui, ...restMeta } = tool._meta ?? {};
  const { _meta: _meta, ...rest } = tool;
  return {
    ...rest,
    ...(Object.keys(restMeta).length ? { _meta: restMeta } : {}),
  } as T;
}
