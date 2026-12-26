import { isRecord, recordOrEmpty } from "../core/values.js";

export interface HeaderParam { readonly header: string; readonly path: readonly string[] }

const ANNOTATION = "x-mcp-header", TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/, NAMED = new Set(["tools/call", "resources/read", "prompts/get"]);
const KINDS = new Set(["string", "integer", "boolean"]);

export function encodeHeaderValue(value: string): string {
  const plain = /^[\x20-\x7e\t]*$/.test(value) && value === value.trim() && !(value.startsWith("=?base64?") && value.endsWith("?="));
  return plain ? value : `=?base64?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function annotations(node: unknown, names = false): number {
  if (Array.isArray(node)) return node.reduce<number>((sum, item) => sum + annotations(item), 0);
  if (!isRecord(node)) return 0;
  return Object.entries(node).reduce((sum, [key, value]) => sum + (!names && key === ANNOTATION ? 1 : annotations(value, !names && key === "properties")), 0);
}

function reachable(schema: Readonly<Record<string, unknown>>, path: readonly string[] = []): readonly (HeaderParam & { readonly type: unknown })[] {
  return Object.entries(recordOrEmpty(schema["properties"])).flatMap(([name, raw]) => {
    const property = recordOrEmpty(raw), here = [...path, name];
    return [...(Object.hasOwn(property, ANNOTATION) ? [{ header: property[ANNOTATION] as string, path: here, type: property["type"] }] : []), ...reachable(property, here)];
  });
}

export function headerParams(schema: Readonly<Record<string, unknown>>): readonly HeaderParam[] | undefined {
  const total = annotations(schema);
  if (!total) return [];
  const found = reachable(schema);
  const valid = found.length === total && found.every(({ header, type }) => {
    const kinds = (Array.isArray(type) ? type : [type]).filter(kind => kind !== "null");
    return typeof header === "string" && TOKEN.test(header) && kinds.length === 1 && KINDS.has(String(kinds[0]));
  }) && new Set(found.map(({ header }) => header.toLowerCase())).size === total;
  return valid ? found.map(({ header, path }) => ({ header, path })) : undefined;
}

function headerValue(value: unknown): string | undefined {
  if (typeof value === "string" || typeof value === "boolean") return encodeHeaderValue(String(value));
  return Number.isSafeInteger(value) ? String(value) : undefined;
}

export function requestHeaders(method: string, params: Readonly<Record<string, unknown>>, mirrored: readonly HeaderParam[] = []): Readonly<Record<string, string>> {
  const name = NAMED.has(method) ? params["name"] ?? params["uri"] : undefined;
  const own = mirrored.flatMap(({ header, path }) => {
    const value = headerValue(path.reduce<unknown>((node, key) => isRecord(node) && Object.hasOwn(node, key) ? node[key] : undefined, params["arguments"]));
    return value === undefined ? [] : [[`Mcp-Param-${header}`, value] as const];
  });
  return { "Mcp-Method": method, ...(typeof name === "string" ? { "Mcp-Name": encodeHeaderValue(name) } : {}), ...Object.fromEntries(own) };
}
