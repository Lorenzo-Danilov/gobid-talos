import {resolvePage} from "./resolve-page.js";
import { describeTools } from "../extensions/tool-descriptions.js";
import type { Tool, ToolContext, ToolHandlerOutput } from "../core/types.js";
import { nativeCall, protocolCatalog, protocolError, protocolResult } from "./protocol-catalog.js";
import { PROTOCOL_TOOLS } from "./capabilities.js";
import { recordRevision } from "./contract-ledger.js";
import { DISCOVERY_TOOL_NAMES } from "./discovery.js";
import { ToolSpaceError } from "../core/tool-space.js";
import { authoringFamilies, authoringGuide } from "./family-guides.js";
import { DEFAULT_RADAR_LIMIT, MAX_RADAR_LIMIT, parseRadarRequest, radarHits, toolMapSummary, type ToolRadarHit } from "./tool-space-query.js";

const MAP_SUMMARY_NAMES = 40;
const GUIDE_HINT = "The authoring guide for these families did not fit schema_budget: repeat offset 0 with a larger schema_budget to read it.";

function guideOption(families: Iterable<string>, offset: number): { optional?: { data: { guide: string }; fallback: { guide_hint: string } } } {
  if (offset !== 0) return {};
  const guide = authoringGuide(families);
  return guide ? { optional: { data: { guide }, fallback: { guide_hint: GUIDE_HINT } } } : {};
}

function stringListArg(input: unknown): string[] | undefined {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > 24 || input.some(item => typeof item !== "string" || !item.trim())) return;
  return [...new Set((input as string[]).map(value => value.trim()))];
}

function integerArg(input: unknown, fallback: number, min: number, max: number): number | undefined {
  if (input === undefined) return fallback;
  return typeof input === "number" && Number.isSafeInteger(input) && input >= min && input <= max ? input : undefined;
}

export const resolveTool: Tool = {
  name: "resolve",
  execution: "parallel",
  description: "Resolve exact capability IDs or tool names into reusable input contracts and a catalog revision. "
    + "Interpret the user's language yourself; capabilities are stable IDs, not natural-language queries. "
    + "Batch everything needed. No arguments lists families; namespace lists operations (tools lists all tools). "
    + "radar searches the catalog instead: {text:\"words describing the action\"} matches names and descriptions, {query:{axis:value}} or {near:tool} rank by angle on the tool map, together they are fused; hits come with their contracts "
    + "and combine with names/capabilities. radar:{} lists the axes. "
    + "Each contract lists its continuations by name: they run with the same revision, resolve them only when you need their schema. "
    + "Pages fit schema_budget. Follow next_offset with the same selection and revision. Does not execute or activate tools. Reuse contracts with execute.",
  schema: { type: "object", properties: {
    capabilities: { type: "array", items: { type: "string" }, maxItems: 24 },
    names: { type: "array", items: { type: "string" }, maxItems: 24 },
    revision:{type:"string",description:"Omit on the first request. On subsequent pages copy the exact returned revision; never invent a revision"},
    namespace: { type: "string",description:"Inventory family when no names/capabilities are selected; explicit selections take precedence" }, offset: { type: "integer", minimum: 0 },
    limit: { type: "integer", minimum: 1, maximum: 50 },
    schema_budget: { type: "integer", minimum: 100, maximum: 32000, description: "Estimated tokens, default 4000" },
    radar: { type: "object", description: "Tool search: by words, by angle on the tool map (within max_angle, ranked by cos(theta)), or both fused in one ranking", properties: {
      query: { type: "object", additionalProperties: { type: "number", minimum: -1, maximum: 1 }, description: "Sparse request vector, axis -> value in [-1, 1]" },
      near: { type: "string", description: "Exact tool name: its neighbours instead of a query" },
      text: { type: "string", maxLength: 300, description: "What the tool must do, in English keywords plus the user's own words and the product name; works alone or with query/near" },
      max_angle: { type: "number", minimum: 0, maximum: 180, description: "Opening in degrees, default 60" },
      limit: { type: "integer", minimum: 1, maximum: MAX_RADAR_LIMIT, description: `Maximum hits, default ${DEFAULT_RADAR_LIMIT}` },
    } },
  } },
  handler: async (input, ctx) => {
    if (ctx.tools) recordRevision(ctx.tools, ctx.sessionDir);
    return resolve(input, ctx);
  },
};

async function resolve(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolHandlerOutput> {
  if (ctx.signal.aborted) return protocolError("cancelled", "Resolution cancelled.");
  if (!ctx.tools) return protocolError("unavailable", "Tool registry unavailable.");
  const capabilities = stringListArg(input["capabilities"]);
  const requested = stringListArg(input["names"]);
  const offset = integerArg(input["offset"], 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = integerArg(input["limit"], 30, 1, 50);
  const budget = integerArg(input["schema_budget"], 4000, 100, 32000);
  if (!capabilities || !requested || offset === undefined || limit === undefined || budget === undefined
    || input["namespace"] !== undefined && typeof input["namespace"] !== "string"
    || input.revision!==undefined&&(typeof input.revision!=="string"||input.revision.length>256)) {
    return protocolError("invalid_input", "Use arrays of up to 24 exact IDs/names and integer limits within the schema.");
  }
  const namespace = String(input["namespace"] ?? "").trim();
  const catalog = protocolCatalog(ctx.tools);
  const revision=typeof input.revision==="string"?input.revision.trim():undefined;
  if(offset>0&&revision==="latest")return protocolError("invalid_input","Continuation pages require the exact returned revision; restart from offset 0.",{revision:catalog.revision,retry:{offset:0,revision:catalog.revision}});
  if(revision&&!(offset===0&&revision==="latest")&&revision!==catalog.revision)return protocolError("stale_contract","The catalog changed; restart resolution from offset 0.",{revision:catalog.revision});
  const currentRevision=()=>protocolCatalog(ctx.tools!).revision;
  let radar: { readonly max_angle: number; readonly hits: readonly ToolRadarHit[] } | undefined;
  if (input["radar"] !== undefined) {
    const request = parseRadarRequest(input["radar"]);
    if (typeof request === "string") return protocolError("invalid_input", request);
    try {
      if (request.query === undefined && request.near === undefined && request.text === undefined) {
        const map = toolMapSummary(ctx);
        return protocolResult({ status: "map", revision: catalog.revision, axes: map.axes, total: map.total, defaults: map.defaults,
          project: map.project, auto: map.auto.slice(0, MAP_SUMMARY_NAMES), auto_total: map.auto.length,
          hint: "Search with radar:{text:\"...\"}, radar:{query:{axis:value}} or radar:{near:tool}. Correct a misplaced tool with toolspace.set." });
      }
      radar = { max_angle: request.maxAngle, hits: radarHits(ctx, request) };
    } catch (err) {
      if (err instanceof ToolSpaceError) return protocolError("invalid_input", err.message, { hint: "radar:{} lists the axes of the tool map." });
      throw err;
    }
  }
  if (!capabilities.length && !requested.length && !radar) {
    const rows: unknown[] = namespace === "tools"
      ? [...catalog.tools.values()].filter(tool => !PROTOCOL_TOOLS.has(tool.name)).map(tool => ({
        name: tool.name, description: tool.description.replace(/\s+/g, " ").slice(0, 180),
        capabilities: ctx.tools!.get(tool.name)?.capabilities ?? [],
      }))
      : namespace
        ? [...catalog.capabilities.keys()].filter(cap => cap.startsWith(`${namespace}.`)).sort()
        : [...new Set([...catalog.capabilities.keys()].map(cap => cap.split(".")[0]!)), "tools"].sort();
    return resolvePage({offset,limit,total:rows.length,budget,revision:catalog.revision,currentRevision,...guideOption(namespace?[namespace]:[],offset),
      load:async index=>{
        if(namespace!=="tools")return rows[index];
        const name=(rows[index] as {name:string}).name;
        const [tool]=await describeTools(ctx.tools!,[catalog.tools.get(name)!],ctx.signal,ctx);
        return {name:tool!.name,description:tool!.description.replace(/\s+/g," ").slice(0,180),capabilities:ctx.tools!.get(name)?.capabilities??[]};
      },data:(entries,next)=>({status:"inventory",revision:catalog.revision,namespace:namespace||"families",entries,total:rows.length,offset,next_offset:next})});
  }
  const unknown = capabilities.filter(cap => !catalog.capabilities.has(cap));
  const names = new Set([...(radar?.hits.map(hit => hit.tool) ?? []), ...requested, ...capabilities.flatMap(cap => catalog.capabilities.get(cap) ?? [])]);
  const unavailable = [...names].filter(name => !catalog.tools.has(name) || PROTOCOL_TOOLS.has(name));
  const pending = [...names].filter(name => !unavailable.includes(name));
  const included = new Set<string>(pending);
  const missingContinuations = new Set<string>();
  for (const name of pending) {
    for (const next of ctx.tools.get(name)?.continuations ?? []) {
      if (!catalog.tools.has(next) || PROTOCOL_TOOLS.has(next)) missingContinuations.add(next);
    }
  }
  const ordered=[...included];
  const contract=async(index:number)=>{
    const name=ordered[index]!,[def]=await describeTools(ctx.tools!,[catalog.tools.get(name)!],ctx.signal,ctx);
    const tool=ctx.tools!.get(name);if(!tool)return null;
    return {name,description:def!.description,inputSchema:def!.inputSchema,
      ...(def!.outputSchema?{outputSchema:def!.outputSchema}:{}),...(def!.annotations?{annotations:def!.annotations}:{}),...(def!._meta?{_meta:def!._meta}:{}),
      mode:nativeCall(tool)?"native":name==="run_program"?"program":name==="tool_invoke"?"legacy":DISCOVERY_TOOL_NAMES.has(name)?"call":"call_or_program",
      continuations:tool.continuations??[]};
  };
  const incomplete = unknown.length > 0 || unavailable.length > 0 || missingContinuations.size > 0;
  const families = authoringFamilies([...capabilities, ...ordered.flatMap(name => ctx.tools!.get(name)?.capabilities ?? [])]);
  return resolvePage({offset,limit,total:ordered.length,budget,revision:catalog.revision,currentRevision,load:contract,error:incomplete,...guideOption(families,offset),
    data:(contracts,next)=>({status:incomplete?ordered.length?"partial":"unavailable":next!==null?"partial":"ready",
      revision:catalog.revision,contracts,total:ordered.length,offset,next_offset:next,
      ...(radar?{radar:radar.hits.length?radar:{...radar,hint:"No match: describe the action with other words in radar.text, or widen max_angle."}}:{}),
      ...(unknown.length?{unknown_capabilities:unknown,hint:"List a namespace or use exact names; availability is catalog-scoped."}:{}),
      ...(unavailable.length?{unavailable_tools:unavailable}:{}),...(missingContinuations.size?{unavailable_continuations:[...missingContinuations]}:{})})});
}
