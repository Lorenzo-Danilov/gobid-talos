import { isRecord } from "../core/values.js";
import type { ToolCallPart } from "../core/types.js";
import { normalizeToolInput } from "./normalize-input.js";

type Input = Readonly<Record<string, unknown>>;
type Schema = Readonly<Record<string, unknown>>;

const MAX_TIMEOUT_SECONDS = 3600;
const FILE_ALIASES: Readonly<Record<string, string>> = { file_path: "path" };
const ALIASES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  bash: { cmd: "command", timeout: "timeout_seconds" },
  read_file: FILE_ALIASES, write_file: FILE_ALIASES, edit_file: { ...FILE_ALIASES, replaceAll: "replace_all" },
  apply_patch: { patch: "input", patchText: "input" },
};

export function canonicalToolCall(call: ToolCallPart, schemaOf: (name: string) => Schema | undefined): ToolCallPart {
  const wrapped = call.name === "execute" && call.input["mode"] === "call" ? call.input["tool"]
    : call.name === "tool_invoke" ? call.input["name"] : undefined;
  if (typeof wrapped === "string") {
    const args = call.input["args"];
    if (!isRecord(args)) return call;
    const renamed = canonicalInput(wrapped.trim(), args, schemaOf(wrapped.trim()));
    return renamed === args ? call : { ...call, input: { ...call.input, args: renamed } };
  }
  const input = canonicalInput(call.name, call.input, schemaOf(call.name));
  return input === call.input ? call : { ...call, input };
}

function canonicalInput(name: string, input: Record<string, unknown>, schema: Schema | undefined): Record<string, unknown> {
  const aliases = Object.hasOwn(ALIASES, name) ? ALIASES[name]! : undefined, known = schema?.["properties"];
  if (!aliases || !isRecord(known) || !isRecord(input)) return input;
  const flat = normalizeToolInput(input, schema);
  const used = Object.entries(aliases).filter(([alias, field]) =>
    flat[alias] !== undefined && flat[field] === undefined && Object.hasOwn(known, field) && !Object.hasOwn(known, alias));
  if (!used.length) return input;
  const rest = Object.fromEntries(Object.entries(flat).filter(([key]) => !used.some(([alias]) => alias === key)));
  return { ...rest, ...Object.fromEntries(used.map(([alias, field]) => [field, aliasValue(flat, alias, field)])) };
}

function aliasValue(input: Input, alias: string, field: string): unknown {
  const value = input[alias];
  if (field !== "timeout_seconds") return value;
  const amount = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof amount === "number" && amount > MAX_TIMEOUT_SECONDS ? amount / 1000 : amount;
}
