import {agentListing} from "../plugins/mod-agent-types.js";
import { PROTOCOL_TOOLS, NATIVE_CALL_TOOLS } from "../tools/capabilities.js";
import { isDeepStrictEqual } from "node:util";
import type { ToolContext, ToolDef } from "../core/types.js";
import { hookToolContext } from "../hooks/tool-context.js";
import { redactToolResult } from "../core/secrets.js";

type Registry = NonNullable<ToolContext["tools"]>;
interface Cache { readonly revision: string; readonly values: Map<string, { readonly tool: unknown; readonly description: string; readonly deferred?: boolean }> }
const epochs = new WeakMap<object, number>();
export function invalidateToolDescriptions(middleware: object): void { epochs.set(middleware, (epochs.get(middleware) ?? 0) + 1); }
const owners = new WeakMap<Registry, string>();
const caches = new WeakMap<Registry, Map<string, Cache>>();

export async function describeTools(tools: Registry, definitions: readonly ToolDef[], signal: AbortSignal, context?: ToolContext, fallback?: Pick<ToolContext, "sessionId" | "cwd" | "env" | "fsRoots" | "filePolicy">): Promise<readonly ToolDef[]> {
  const middleware = tools.middleware;
  if (!middleware) return definitions;
  const revision = middleware.revision + ":" + (epochs.get(middleware) ?? 0);
  const session = context?.sessionId ?? fallback?.sessionId;
  const owner = (session ?? "") + ":" + revision;
  if (owners.get(tools) !== owner) { tools.clearDescriptionPlacements?.(); owners.set(tools, owner); }
  if (!middleware.has("tool.describe")) return definitions;
  let sessions = caches.get(tools); if (!sessions) caches.set(tools, sessions = new Map());
  let cache = session ? sessions.get(session) : undefined;
  if (!cache || cache.revision !== revision) {
    cache = { revision, values: new Map() };
    if (session) { if (sessions.size >= 64) sessions.delete(sessions.keys().next().value!); sessions.set(session, cache); }
  }
  const identities = new Map(definitions.map(definition => [definition.name, tools.get(definition.name)]));
  const described: ToolDef[] = [];
  for (const definition of definitions) {
    signal.throwIfAborted();
    const native = tools.get(definition.name), deferred = tools.descriptionPlacementBase?.(definition.name) ?? tools.isDeferred?.(definition.name) ?? false;
    const key = definition.name + ":" + deferred, cached = cache.values.get(key);
    let description = definition.description, placement: boolean | undefined;
    if (native && cached?.tool === native) { description = cached.description; placement = cached.deferred; }
    else {
      const owner = native?._meta?.["talos.modOwner"];
      const provider = typeof owner === "string" ? { plugin: owner, tier: "user" }
        : definition.name.startsWith("mcp__") ? { plugin: "mcp:" + definition.name.split("__")[1], tier: "user" }
          : { plugin: "engine", tier: "core" };
      const input = { tool: definition.name, description, provider, ...(deferred ? { isDeferred: true } : {}) };
      const dispatch = () => middleware.dispatch("tool.describe", input, async value => {
        if (value.tool !== input.tool || !isDeepStrictEqual(value.provider, provider)) throw new Error("Identità tool.describe modificata");
        return value;
      }, { signal, validateResult: value => {
        const result = value as Record<string, unknown> | undefined;
        if (!result || typeof result !== "object" || Array.isArray(result) || typeof result.description !== "string"
          || result.description.length > 64000 || result.description.includes("\0")) throw new Error("Descrizione tool non valida");
        if (result.isDeferred !== undefined && typeof result.isDeferred !== "boolean") throw new Error("isDeferred deve essere booleano");
        if (result.isDeferred === true && !deferred && (PROTOCOL_TOOLS.has(definition.name) || NATIVE_CALL_TOOLS.has(definition.name) || native?.requiresNativeCall)) throw new Error("Tool di protocollo/native non differibile");
        if (result.isDeferred !== undefined && !tools.setDescriptionPlacement) throw new Error("Host privo di selezione diretto/differito");
      } });
      try {
        const result = await (context ? hookToolContext.run(context, dispatch) : dispatch()) as { description: string; isDeferred?: boolean };
        signal.throwIfAborted();
        if (tools.get(definition.name) !== native) throw new Error("Tool sostituito durante tool.describe");
        description = result.description; placement = result.isDeferred;
        if (cache.values.size >= 2048) cache.values.clear();
        if (native) cache.values.set(key, { tool: native, description, deferred: placement });
      } catch { signal.throwIfAborted(); }
    }
    if (tools.get(definition.name) !== native) throw new Error("Tool sostituito durante tool.describe");
    tools.setDescriptionPlacement?.(definition.name, placement);
    const redaction = context ?? fallback;
    const safe = redaction ? redactToolResult(redaction, { type: "tool_result", callId: "tool-description", output: description, isError: false }).output : description;
    described.push(Object.freeze({ ...definition, description: safe }));
  }
  for (const [name, identity] of identities) if (tools.get(name) !== identity) throw new Error("Catalogo modificato durante tool.describe");
  if (revision !== middleware.revision + ":" + (epochs.get(middleware) ?? 0) || owners.get(tools) !== owner) {
    tools.clearDescriptionPlacements?.(); caches.delete(tools); return definitions;
  }
  return described;
}

export async function describeModelTools(tools: Registry, signal: AbortSignal, context?: ToolContext, fallback?: Pick<ToolContext, "sessionId" | "cwd" | "env" | "fsRoots" | "filePolicy">): Promise<readonly ToolDef[]> {
  const inventory = new Map([...(tools.defs?.() ?? []), ...tools.catalog()].map(tool => [tool.name, tool]));
  const described = await describeTools(tools, [...inventory.values()], signal, context, fallback);
  const visible=described.filter(tool => !(tools.isDeferred?.(tool.name) ?? false));
  const scope=context??fallback;
  if(!scope||!visible.some(tool=>tool.name==='agent'))return visible;
  const rawListing=await agentListing({...scope,tools,signal},context);
  const listing=redactToolResult(scope,{type:"tool_result",callId:"agent-listing",output:rawListing,isError:false}).output;
  return visible.map(tool=>tool.name==='agent'?{...tool,description:tool.description+'\n\n'+listing}:tool);
}
