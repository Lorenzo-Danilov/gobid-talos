import { permissionGlob } from "./permission-rules.js";

export type RuleMatch = boolean | "unsure";

const isScalar = (value: unknown): value is string | number | boolean => ["string", "number", "boolean"].includes(typeof value);
const sameText = (pattern: string, value: unknown): boolean => permissionGlob(pattern.toLowerCase(), String(value).toLowerCase());
const PRIMARY_FIELDS: ReadonlySet<string> = new Set(["command", "path", "file_path", "notebook_path", "url"]);

export function ruleParameter(pattern: string): { readonly name: string; readonly value: string } | undefined {
  const colon = pattern.indexOf(":"), name = pattern.slice(0, colon).trim();
  return colon > 0 && name ? { name, value: pattern.slice(colon + 1).trim() } : undefined;
}

function restrictiveValue(pattern: string, value: unknown): RuleMatch {
  if (isScalar(value)) return sameText(pattern, value);
  if (Array.isArray(value)) {
    const matches = value.map(item => isScalar(item) ? sameText(pattern, item) : item === null ? "unsure" : true);
    return matches.includes(true) ? true : matches.includes("unsure") ? "unsure" : false;
  }
  return value !== null && typeof value === "object" ? true : "unsure";
}

export function mcpRuleMatch(pattern: string, input: Readonly<Record<string, unknown>>, kind: "allow" | "ask" | "deny"): RuleMatch {
  if (/^\**$/.test(pattern.trim())) return true;
  const parameter = ruleParameter(pattern);
  if (kind === "allow") {
    if (!parameter) return false;
    const value = Object.hasOwn(input, parameter.name) ? input[parameter.name] : undefined;
    return typeof value === "string" && permissionGlob(parameter.value, value);
  }
  if (!parameter) return "unsure";
  const values = Object.entries(input).filter(([name]) => name.toLowerCase() === parameter.name.toLowerCase()).map(([, value]) => value);
  if (!values.length) return "unsure";
  const matches = values.map(value => restrictiveValue(parameter.value, value));
  return matches.includes(true) ? true : matches.includes("unsure") ? "unsure" : false;
}

export function inputParameterMatch(pattern: string, input: Readonly<Record<string, unknown>>): boolean {
  const parameter = ruleParameter(pattern);
  if (!parameter || PRIMARY_FIELDS.has(parameter.name) || !Object.hasOwn(input, parameter.name)) return false;
  const value = input[parameter.name];
  return isScalar(value) && permissionGlob(parameter.value, String(value));
}
