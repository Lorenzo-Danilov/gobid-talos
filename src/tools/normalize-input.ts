const WRAPPER_KEYS: readonly string[] = [
  "args",
  "arguments",
  "argument",
  "input",
  "inputs",
  "parameters",
  "params",
  "kwargs",
  "tool_input",
];

const MAX_UNWRAP_DEPTH = 3;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (!/^[[{"]|^-?\d|^true$|^false$|^null$/.test(trimmed)) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

function schemaProperties(schema?: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const props = schema?.["properties"];
  return isPlainObject(props) ? props : {};
}

function declaredType(prop: unknown): string {
  if (!isPlainObject(prop)) return "";
  const t = prop["type"];
  if (typeof t === "string") return t;
  if (Array.isArray(t)) {
    const first = t.find((x) => typeof x === "string" && x !== "null");
    return typeof first === "string" ? first : "";
  }
  return "";
}

function coerceValue(value: unknown, type: string): unknown {
  if (typeof value !== "string") return value;
  if (type === "object" || type === "array") {
    const parsed = parseJson(value);
    if (type === "object" && isPlainObject(parsed)) return parsed;
    if (type === "array" && Array.isArray(parsed)) return parsed;
    return value;
  }
  if (type === "number" || type === "integer") {
    const trimmed = value.trim();
    if (!trimmed) return value;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : value;
  }
  if (type === "boolean") {
    const v = value.trim().toLowerCase();
    if (v === "true") return true;
    if (v === "false") return false;
    return value;
  }
  return value;
}

function unwrapOnce(
  input: Record<string, unknown>,
  known: Record<string, unknown>,
): Record<string, unknown> | null {
  for (const key of WRAPPER_KEYS) {
    if (!(key in input)) continue;
    if (key in known) continue;
    const raw = input[key];
    const value = typeof raw === "string" ? parseJson(raw) : raw;
    if (!isPlainObject(value)) continue;
    const rest = { ...input };
    delete rest[key];
    return { ...rest, ...value };
  }
  return null;
}

export function normalizeToolInput(
  raw: unknown,
  schema?: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const known = schemaProperties(schema);

  let current: unknown = raw;
  if (typeof current === "string") current = parseJson(current);
  if (!isPlainObject(current)) return {};

  let out: Record<string, unknown> = current;
  for (let i = 0; i < MAX_UNWRAP_DEPTH; i += 1) {
    const next = unwrapOnce(out, known);
    if (!next) break;
    out = next;
  }

  let coerced: Record<string, unknown> | null = null;
  for (const [key, value] of Object.entries(out)) {
    const type = declaredType(known[key]);
    if (!type) continue;
    const next = coerceValue(value, type);
    if (next !== value) {
      coerced = coerced ?? { ...out };
      coerced[key] = next;
    }
  }
  return coerced ?? out;
}

export function describeReceivedKeys(input: unknown): string {
  if (!isPlainObject(input)) return typeof input === "undefined" ? "nessuna" : `valore ${typeof input}`;
  const keys = Object.keys(input);
  return keys.length ? keys.join(", ") : "nessuna";
}

export function missingParamError(param: string, input: unknown, example: string): string {
  return (
    `errore: parametro \`${param}\` mancante o vuoto. ` +
    `Chiavi ricevute: ${describeReceivedKeys(input)}. ` +
    `Passa gli argomenti come oggetto piatto, es. ${example}`
  );
}
