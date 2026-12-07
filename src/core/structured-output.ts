export type OutputSchema = Record<string, unknown> | boolean;
const supported = new Set(["type", "properties", "required", "additionalProperties", "items", "enum", "const", "anyOf", "allOf", "oneOf", "not", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength", "minItems", "maxItems", "uniqueItems", "description", "title", "$schema", "$id", "$defs", "$ref", "default"]);
function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => jsonEqual(item, b[index]));
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && jsonEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}
export function checkOutputSchema(schema: unknown, root: unknown = schema, depth = 0): asserts schema is OutputSchema {
  if (!depth && JSON.stringify(schema)?.length > 128000) throw new Error("Schema structured output oltre 128 KiB");
  if (typeof schema === "boolean") return;
  if (!schema || typeof schema !== "object" || Array.isArray(schema) || depth > 30) throw new Error("Schema structured output non valido");
  const value = schema as Record<string, unknown>;
  for (const key of Object.keys(value)) if (!supported.has(key)) throw new Error("Keyword structured output non supportata: " + key);
  if (value["$ref"] !== undefined) {
    if (typeof value["$ref"] !== "string" || !value["$ref"].startsWith("#/$defs/")) throw new Error("Sono ammessi solo riferimenti locali $defs");
    if (!(root as Record<string, unknown>)["$defs"] || !Object.hasOwn((root as Record<string, unknown>)["$defs"] as object, value["$ref"].slice(8))) throw new Error("Riferimento schema assente");
  }
  for (const key of ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength", "minItems", "maxItems"]) {
    const bound = value[key];
    if (bound !== undefined && (typeof bound !== "number" || !Number.isFinite(bound) || /^(?:min|max)(?:Length|Items)$/.test(key) && (!Number.isInteger(bound) || bound < 0))) throw new Error("Limite schema non valido: " + key);
  }
  for (const key of ["description", "title", "$schema", "$id"]) if (value[key] !== undefined && typeof value[key] !== "string") throw new Error("Annotazione schema non valida: " + key);
  if (value["uniqueItems"] !== undefined && typeof value["uniqueItems"] !== "boolean") throw new Error("uniqueItems deve essere booleano");
  if (value["$defs"] !== undefined && (!value["$defs"] || typeof value["$defs"] !== "object" || Array.isArray(value["$defs"]))) throw new Error("$defs schema non valido");
  if (value["enum"] !== undefined && (!Array.isArray(value["enum"]) || !value["enum"].length || value["enum"].some((item, index, all) => all.slice(0, index).some(previous => jsonEqual(item, previous))))) throw new Error("enum schema vuoto o duplicato");
  if (Array.isArray(value["type"]) && (!value["type"].length || new Set(value["type"]).size !== value["type"].length)) throw new Error("Lista type schema vuota o duplicata");
  if (value["type"] !== undefined && (Array.isArray(value["type"]) ? value["type"] : [value["type"]]).some(type => !["object", "array", "string", "number", "integer", "boolean", "null"].includes(String(type)))) throw new Error("Tipo schema non valido");
  if (value["required"] !== undefined && (!Array.isArray(value["required"]) || value["required"].some(key => typeof key !== "string") || Array.isArray(value["required"]) && new Set(value["required"]).size !== value["required"].length)) throw new Error("required schema non valido");
  const properties = value["properties"] as Record<string, unknown> | undefined;
  if (properties !== undefined && (!properties || typeof properties !== "object" || Array.isArray(properties))) throw new Error("properties schema non valido");
  if (value["additionalProperties"] === false && (value["required"] as string[] ?? []).some(key => !Object.hasOwn(properties ?? {}, key))) throw new Error("Schema contraddittorio: chiave required esclusa da additionalProperties");
  for (const [low, high] of [["minimum", "maximum"], ["minItems", "maxItems"], ["minLength", "maxLength"]]) if (typeof value[low!] === "number" && typeof value[high!] === "number" && Number(value[low!]) > Number(value[high!])) throw new Error("Limiti schema contraddittori");
  for (const [key, item] of Object.entries(value)) {
    if (["properties", "$defs"].includes(key)) for (const sub of Object.values(item as object)) checkOutputSchema(sub, root, depth + 1);
    else if (["anyOf", "allOf", "oneOf"].includes(key)) { if (!Array.isArray(item) || !item.length) throw new Error("Combinazione schema vuota"); for (const sub of item) checkOutputSchema(sub, root, depth + 1); }
    else if (["items", "not", "additionalProperties"].includes(key)) checkOutputSchema(item, root, depth + 1);
  }
}
export function outputSchemaError(schema: OutputSchema, value: unknown, root: OutputSchema = schema, path = "$", depth = 0): string | null {
  if (depth > 50) return path + ": annidamento oltre limite"; if (schema === true) return null; if (schema === false) return path + ": valore non consentito";
  if (schema["$ref"]) { const name = String(schema["$ref"]).slice(8); const error = outputSchemaError(((root as Record<string, unknown>)["$defs"] as Record<string, OutputSchema>)[name]!, value, root, path, depth + 1); if (error) return error; }
  const types = schema["type"] ? Array.isArray(schema["type"]) ? schema["type"] : [schema["type"]] : [];
  if (typeof value === "number" && !Number.isFinite(value)) return path + ": numero non finito";
  const actual = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (types.length && !types.some(type => type === actual || type === "integer" && typeof value === "number" && Number.isInteger(value))) return path + ": tipo inatteso";
  const same = jsonEqual;
  if (schema["enum"] && !(schema["enum"] as unknown[]).some(item => same(item, value)) || Object.hasOwn(schema, "const") && !same(schema["const"], value)) return path + ": valore fuori enum/const";
  for (const kind of ["anyOf", "allOf", "oneOf"] as const) if (Array.isArray(schema[kind])) { const passes = (schema[kind] as OutputSchema[]).filter(sub => !outputSchemaError(sub, value, root, path, depth + 1)).length; if (kind === "anyOf" && !passes || kind === "allOf" && passes !== schema[kind].length || kind === "oneOf" && passes !== 1) return path + ": " + kind + " non soddisfatto"; }
  if (schema["not"] !== undefined && !outputSchemaError(schema["not"] as OutputSchema, value, root, path, depth + 1)) return path + ": not non soddisfatto";
  if (typeof value === "number") for (const [key, bad] of [["minimum", value < Number(schema["minimum"])], ["maximum", value > Number(schema["maximum"])], ["exclusiveMinimum", value <= Number(schema["exclusiveMinimum"])], ["exclusiveMaximum", value >= Number(schema["exclusiveMaximum"])]] as const) if (schema[key] !== undefined && bad) return path + ": " + key;
  if (typeof value === "string" && (schema["minLength"] !== undefined && Array.from(value).length < Number(schema["minLength"]) || schema["maxLength"] !== undefined && Array.from(value).length > Number(schema["maxLength"]))) return path + ": lunghezza stringa";
  if (Array.isArray(value)) {
    if (schema["minItems"] !== undefined && value.length < Number(schema["minItems"]) || schema["maxItems"] !== undefined && value.length > Number(schema["maxItems"])) return path + ": numero elementi";
    if (schema["uniqueItems"] && value.some((item, index) => value.slice(0, index).some(previous => same(item, previous)))) return path + ": elementi duplicati";
    if (schema["items"] !== undefined) for (let index = 0; index < value.length; index++) { const error = outputSchemaError(schema["items"] as OutputSchema, value[index], root, path + "[" + index + "]", depth + 1); if (error) return error; }
  } else if (value && typeof value === "object") {
    for (const key of schema["required"] as string[] ?? []) if (!Object.hasOwn(value, key)) return path + ": manca " + key;
    const properties = schema["properties"] as Record<string, OutputSchema> ?? {};
    for (const [key, item] of Object.entries(value)) { const sub = Object.hasOwn(properties, key) ? properties[key]! : schema["additionalProperties"] as OutputSchema ?? true; const error = outputSchemaError(sub, item, root, path + "." + key, depth + 1); if (error) return error; }
  }
  return null;
}
export function extractStructuredOutput(text: string): unknown {
  if (text.length > 256000) throw new Error("Risposta strutturata oltre 256 KiB");
  try { return JSON.parse(text); } catch {}
  const fenced = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].at(-1)?.[1]; if (fenced) return JSON.parse(fenced);
  const starts: number[] = [], ends: number[] = [];
  for (let index = 0; index < text.length && starts.length < 8; index++) if (text[index] === "{" || text[index] === "[") starts.push(index);
  for (let index = text.length - 1; index >= 0 && ends.length < 8; index--) if (text[index] === "}" || text[index] === "]") ends.push(index + 1);
  for (const start of starts) for (const end of ends) if (end > start) { try { return JSON.parse(text.slice(start, end)); } catch {} }
  throw new Error("Risposta del sottoagente priva di JSON valido");
}
