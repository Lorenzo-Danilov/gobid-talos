import type { ToolContext } from "../core/types.js";
import { DEFAULT_MAX_ANGLE, ToolSpaceError, loadToolSpace, parseCoords, radar, toolSpacePath } from "../core/tool-space.js";
import { composeToolSpace, type PointSource, type ToolFacts } from "../core/tool-space-defaults.js";
import { rerankByText, rerankPool } from "../core/tool-space-text.js";
import { PROTOCOL_TOOLS } from "./capabilities.js";
import { protocolCatalog } from "./protocol-catalog.js";

export const DEFAULT_RADAR_LIMIT = 5;
export const MAX_RADAR_LIMIT = 24;
export const MAX_RADAR_TEXT = 300;

export interface RadarRequest {
  readonly query?: unknown;
  readonly near?: string;
  readonly text?: string;
  readonly maxAngle: number;
  readonly limit: number;
}

export interface ToolRadarHit {
  readonly tool: string;
  readonly cos: number;
  readonly angle: number;
  readonly source: PointSource;
  readonly text?: number;
  readonly note?: string;
}

export interface ToolMapSummary {
  readonly axes: readonly string[];
  readonly total: number;
  readonly defaults: number;
  readonly auto: readonly string[];
  readonly project: readonly string[];
}

export function toolSpaceFile(ctx: ToolContext): string {
  return toolSpacePath(ctx.cwd, ctx.env ?? process.env);
}

export function catalogFacts(ctx: ToolContext): readonly ToolFacts[] | undefined {
  const registry = ctx.tools;
  if (!registry) return undefined;
  return [...protocolCatalog(registry).tools.values()].filter((def) => !PROTOCOL_TOOLS.has(def.name)).map((def) => {
    const capabilities = registry.get(def.name)?.capabilities;
    return { name: def.name, description: def.description, ...(capabilities ? { capabilities } : {}) };
  });
}

export function parseRadarRequest(input: unknown): RadarRequest | string {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return "radar is an object: {query} or {near}, optional max_angle and limit; {} summarizes the map.";
  const raw = input as Record<string, unknown>;
  const maxAngle = raw["max_angle"] ?? DEFAULT_MAX_ANGLE, limit = raw["limit"] ?? DEFAULT_RADAR_LIMIT;
  if (typeof maxAngle !== "number" || !(maxAngle >= 0 && maxAngle <= 180)) return "radar.max_angle is a number of degrees between 0 and 180.";
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_RADAR_LIMIT) return `radar.limit is an integer between 1 and ${MAX_RADAR_LIMIT}.`;
  if (raw["near"] !== undefined && (typeof raw["near"] !== "string" || !raw["near"].trim())) return "radar.near is the exact name of a tool.";
  if (raw["query"] !== undefined && raw["near"] !== undefined) return "Use radar.query or radar.near, not both.";
  if (raw["text"] !== undefined && (typeof raw["text"] !== "string" || raw["text"].length > MAX_RADAR_TEXT)) return `radar.text is a short string, at most ${MAX_RADAR_TEXT} characters.`;
  const text = typeof raw["text"] === "string" ? raw["text"].replace(/\s+/g, " ").trim() : "";
  if (text && raw["query"] === undefined && raw["near"] === undefined) return "radar.text reranks a radar.query or radar.near; it does not search alone.";
  return {
    ...(raw["query"] !== undefined ? { query: raw["query"] } : {}),
    ...(typeof raw["near"] === "string" ? { near: raw["near"].trim() } : {}),
    ...(text ? { text } : {}),
    maxAngle, limit,
  };
}

function effectiveMap(ctx: ToolContext) {
  const facts = catalogFacts(ctx) ?? [];
  const known = new Set(facts.map((fact) => fact.name));
  const composed = composeToolSpace(loadToolSpace(toolSpaceFile(ctx)), facts);
  const points = Object.fromEntries(Object.entries(composed.space.points).filter(([tool]) => known.has(tool)));
  const descriptions = new Map(facts.map((fact) => [fact.name, fact.description ?? ""]));
  return { space: { ...composed.space, points }, sources: composed.sources, descriptions };
}

export function radarHits(ctx: ToolContext, request: RadarRequest): readonly ToolRadarHit[] {
  const { space, sources, descriptions } = effectiveMap(ctx);
  if (request.near !== undefined && !(request.near in space.points)) {
    throw new ToolSpaceError(`${request.near} is not in the tool map of this catalog.`);
  }
  const query = request.near !== undefined ? space.points[request.near]!.coords : parseCoords(space.axes, request.query, "radar.query");
  const exclude = request.near ? { exclude: request.near } : {};
  const hits = request.text
    ? rerankByText(radar(space, query, { maxAngle: request.maxAngle, limit: rerankPool(request.limit), ...exclude }),
      (tool) => descriptions.get(tool) ?? "", request.text, request.limit)
    : radar(space, query, { maxAngle: request.maxAngle, limit: request.limit, ...exclude });
  return hits.map((hit) => ({
    tool: hit.tool, cos: Number(hit.cos.toFixed(4)), angle: Number(hit.angle.toFixed(1)),
    source: sources.get(hit.tool) ?? "project",
    ...("text" in hit && typeof hit.text === "number" ? { text: hit.text } : {}),
    ...(hit.note ? { note: hit.note } : {}),
  }));
}

export function toolMapSummary(ctx: ToolContext): ToolMapSummary {
  const { space, sources } = effectiveMap(ctx);
  const placed = Object.keys(space.points);
  const bySource = (source: PointSource) => placed.filter((tool) => sources.get(tool) === source).sort();
  return { axes: space.axes, total: placed.length, defaults: bySource("default").length, auto: bySource("auto"), project: bySource("project") };
}
