import { switchEnabled, STRICT_TOOLS } from "../core/saved-switch.js";
import type { ToolDef } from "../core/types.js";
import { recordOrEmpty } from "../core/values.js";

export type StrictDialect = "openai" | "anthropic" | "cerebras";
type Schema = Readonly<Record<string, unknown>>;

const SHARED = ["type", "properties", "required", "additionalProperties", "items", "enum", "const", "description", "anyOf"];
const KEYWORDS: Readonly<Record<StrictDialect, ReadonlySet<string>>> = {
  openai: new Set([...SHARED, "minimum", "maximum", "minItems", "maxItems", "pattern"]),
  anthropic: new Set([...SHARED, "minLength", "maxLength"]),
  cerebras: new Set(SHARED),
};
const SCHEMA_REFUSED = /schema|strict|additionalProperties/i;
const MAX_DEPTH = 5;

function closed(raw: unknown, dialect: StrictDialect, depth: number): Schema | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || depth > MAX_DEPTH) return undefined;
  const schema = raw as Schema;
  if (Object.keys(schema).some(key => !KEYWORDS[dialect].has(key))) return undefined;
  if (dialect === "anthropic" && Array.isArray(schema["type"])) return undefined;
  if (schema["anyOf"] !== undefined) {
    const options = Array.isArray(schema["anyOf"]) ? schema["anyOf"].map(option => closed(option, dialect, depth + 1)) : [];
    return depth > 0 && options.length && options.every(Boolean) ? { ...schema, anyOf: options } : undefined;
  }
  if (schema["type"] === undefined) return Array.isArray(schema["enum"]) || schema["const"] !== undefined ? schema : undefined;
  const types = Array.isArray(schema["type"]) ? schema["type"] : [schema["type"]];
  const items = types.includes("array") ? closed(schema["items"], dialect, depth + 1) : undefined;
  if (types.includes("array") && !items) return undefined;
  const own = items ? { ...schema, items } : schema;
  if (!types.includes("object")) return own;
  const names = Object.keys(recordOrEmpty(schema["properties"])), required = Array.isArray(schema["required"]) ? schema["required"] : [];
  if (![undefined, false].includes(schema["additionalProperties"] as undefined) || !names.length && schema["additionalProperties"] !== false) return undefined;
  const properties = Object.entries(recordOrEmpty(schema["properties"])).map(([name, value]) => [name, closed(value, dialect, depth + 1)] as const);
  if (properties.some(([, value]) => !value) || dialect !== "anthropic" && !names.every(name => required.includes(name))) return undefined;
  return { ...own, properties: Object.fromEntries(properties), required, additionalProperties: false };
}

export function strictSchema(schema: unknown, dialect: StrictDialect): Schema | undefined {
  return recordOrEmpty(schema)["type"] === "object" ? closed(schema, dialect, 0) : undefined;
}

export function strictDialect(baseUrl: string): StrictDialect | undefined {
  let host: string;
  try { host = new URL(baseUrl).hostname; } catch { return undefined; }
  return host === "api.openai.com" ? "openai" : host === "api.anthropic.com" ? "anthropic" : host === "api.cerebras.ai" ? "cerebras" : undefined;
}

const refused = new Set<string>();
export function forgetStrictRefusals(): void { refused.clear(); }

export interface StrictPlan { readonly schemas: ReadonlyMap<string, Schema>; refuse(status: number, detail: string): boolean }
export const NO_STRICT: StrictPlan = { schemas: new Map(), refuse: () => false };

export function strictPlan(tools: readonly ToolDef[], baseUrl: string, model: string, env: NodeJS.ProcessEnv): StrictPlan {
  const dialect = tools.length && switchEnabled(env, STRICT_TOOLS) ? strictDialect(baseUrl) : undefined, scope = `${dialect} ${model}`;
  if (!dialect || refused.has(scope)) return NO_STRICT;
  const schemas = new Map(tools.flatMap(tool => { const schema = strictSchema(tool.inputSchema, dialect); return schema ? [[tool.name, schema] as const] : []; }));
  if (!schemas.size || dialect === "cerebras" && schemas.size < tools.length) return NO_STRICT;
  let pending = true;
  return { schemas, refuse: (status, detail) => {
    if (!pending || status !== 400 || !SCHEMA_REFUSED.test(detail)) return false;
    pending = false;
    refused.add(scope);
    return true;
  } };
}
