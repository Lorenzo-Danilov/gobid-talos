import { createHash } from "node:crypto";
import type { RegisteredTool, ToolContext, ToolDef, ToolHandlerOutput } from "../core/types.js";
import { toolInventory } from "./discovery.js";
import { NATIVE_CALL_TOOLS } from "./capabilities.js";

export type ProtocolRegistry = NonNullable<ToolContext["tools"]>;
export interface ProtocolCatalog {
  readonly revision: string;
  readonly tools: ReadonlyMap<string, ToolDef>;
  readonly capabilities: ReadonlyMap<string, readonly string[]>;
}
const cache = new WeakMap<ProtocolRegistry, ProtocolCatalog>();
const identities = new WeakMap<RegisteredTool, number>();
let nextIdentity = 0;

export function catalogRevision(registry: ProtocolRegistry): string {
  if (registry.revision) return registry.revision;
  const rows = toolInventory(registry).map(def => {
    const tool = registry.get(def.name);
    if (tool && !identities.has(tool)) identities.set(tool, ++nextIdentity);
    return [def.name, def.description, def.inputSchema, def.outputSchema, tool && identities.get(tool)];
  }).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex").slice(0, 20);
}

export function protocolCatalog(registry: ProtocolRegistry): ProtocolCatalog {
  const revision = catalogRevision(registry);
  const previous = cache.get(registry);
  if (previous?.revision === revision) return previous;
  const tools = new Map([...toolInventory(registry)].sort((a, b) => a.name.localeCompare(b.name))
    .map(tool => [tool.name, tool] as const));
  const capabilities = new Map<string, string[]>();
  for (const [name] of tools) {
    for (const capability of registry.get(name)?.capabilities ?? []) {
      if (!/^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+$/.test(capability)) continue;
      capabilities.set(capability, [...(capabilities.get(capability) ?? []), name]);
    }
  }
  const catalog = { revision, tools, capabilities };
  cache.set(registry, catalog);
  return catalog;
}

export function nativeCall(tool: RegisteredTool): boolean {
  return tool.requiresNativeCall === true || NATIVE_CALL_TOOLS.has(tool.name);
}

export function protocolResult(data: Record<string, unknown>, isError = false): ToolHandlerOutput {
  return { output: JSON.stringify(data), structuredContent: data, isError };
}

export function protocolError(status: string, detail: string, fields: Record<string, unknown> = {}): ToolHandlerOutput {
  return protocolResult({ status, detail, ...fields }, true);
}
