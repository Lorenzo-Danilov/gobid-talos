import { quoteForPowerShell, quoteForShell } from "./text.js";

export type TemplateScope = Readonly<Record<string, string>>;

const PLACEHOLDER = /\{\{\s*([A-Za-z_][\w.-]*)\s*\}\}/g;
export const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
export const RESERVED_NAMES = new Set(["previous", "steps", "run"]);
const STEP_FIELDS = ["output", "state", "exit_code"];

export function placeholders(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map(match => match[1]!);
}

export function stepKey(name: string): string | undefined {
  return /^[\w-]{1,100}$/.test(name) ? name : undefined;
}

export function stepScopeNames(name: string): string[] {
  const key = stepKey(name);
  return key ? STEP_FIELDS.map(field => `steps.${key}.${field}`) : [];
}

export const PREVIOUS_NAMES = STEP_FIELDS.map(field => `previous.${field}`);
export const RUN_NAMES = ["run.state", "run.failed_step"];

export function unknownPlaceholders(text: string, known: ReadonlySet<string>): string[] {
  return [...new Set(placeholders(text).filter(name => !known.has(name)))];
}

export function quoteFor(shell: string | undefined, value: string): string {
  const target = shell && shell !== "auto" ? shell : process.platform === "win32" ? "cmd" : "sh";
  if (target === "powershell") return quoteForPowerShell(value);
  if (target === "cmd") return '"' + value.replace(/"/g, '""').replace(/%/g, "%%") + '"';
  return quoteForShell(value);
}

export function fillPlaceholders(text: string, scope: TemplateScope, quote?: (value: string) => string): string {
  return text.replace(PLACEHOLDER, (_whole, name: string) => {
    const value = Object.hasOwn(scope, name) ? scope[name]! : "";
    return quote ? quote(value) : value;
  });
}

export function renderValue(value: unknown, scope: TemplateScope): unknown {
  if (typeof value === "string") return fillPlaceholders(value, scope);
  if (Array.isArray(value)) return value.map(item => renderValue(item, scope));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, renderValue(item, scope)]));
  return value;
}

export function truthy(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized !== "" && !["false", "0", "no", "off", "null", "undefined"].includes(normalized);
}

export function compilePattern(pattern: string, label: string): RegExp {
  const inline = /^\(\?([imsx]+)\)/.exec(pattern), extra = inline ? [...new Set(inline[1]!.replace(/[mx]/g, ""))].join("") : "";
  try { return new RegExp(inline ? pattern.slice(inline[0].length) : pattern, "m" + extra); }
  catch (error) { throw new Error(`${label}: espressione regolare non valida (${(error as Error).message})`); }
}

export function capture(output: string, patterns: Readonly<Record<string, string>>): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [name, pattern] of Object.entries(patterns)) {
    const match = compilePattern(pattern, name).exec(output);
    if (match) values[name] = (match[1] ?? match[0]).trim();
  }
  return values;
}
