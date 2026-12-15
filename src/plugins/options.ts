import { statSync } from "node:fs";
import { recordOrEmpty } from "../core/values.js";


export function normalizePluginOptions(fields: Readonly<Record<string, unknown>>, values: Readonly<Record<string, unknown>>, checkRequired = true): Record<string, string> {
  const output: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) if (!Object.hasOwn(fields, key)) {
    if (typeof value !== "string") throw new Error(`Opzione non dichiarata deve essere testuale: ${key}`); output[key] = value;
  }
  for (const [key, raw] of Object.entries(fields)) {
    const field = recordOrEmpty(raw), value = values[key] ?? field["default"], type = field["type"] ?? "string";
    if (value === undefined || value === "") {
      if (checkRequired && field["required"] === true) throw new Error(`Opzione obbligatoria mancante: ${key}`);
      if (value === "") output[key] = ""; continue;
    }
    if (!["string", "number", "boolean", "directory", "file"].includes(String(type))) throw new Error(`Tipo opzione non supportato: ${key}`);
    const choices = field["options"] ?? field["enum"];
    if (choices !== undefined && (!Array.isArray(choices) || !choices.length || choices.some(item => typeof item !== "string"))) throw new Error(`Scelte non valide: ${key}`);
    if (field["multiple"] === true) {
      if (type !== "string") throw new Error(`multiple richiede string: ${key}`);
      let list: unknown = value;
      if (typeof value === "string") { try { list = JSON.parse(value); } catch { throw new Error(`Inserisci una lista JSON: ${key}`); } }
      if (!Array.isArray(list) || list.length > 100 || list.some(item => typeof item !== "string")) throw new Error(`Lista non valida: ${key}`);
      if (Array.isArray(choices) && list.some(item => !choices.includes(item))) throw new Error(`Scegli solo valori consentiti: ${key}`);
      output[key] = JSON.stringify(list); continue;
    }
    if (type === "number") {
      const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
      if (!Number.isFinite(number) || typeof field["min"] === "number" && number < field["min"] || typeof field["max"] === "number" && number > field["max"]) throw new Error(`Numero fuori dai limiti: ${key}`);
      output[key] = String(number);
    } else if (type === "boolean") {
      if (![true, false, "true", "false"].includes(value as boolean | string)) throw new Error(`Booleano non valido: ${key}`);
      output[key] = String(value);
    } else {
      if (typeof value !== "string" || value.includes("\0") || value.length > 30000) throw new Error(`Testo non valido: ${key}`);
      if (Array.isArray(choices) && !choices.includes(value)) throw new Error(`Scegli uno dei valori consentiti: ${key}`);
      if (type === "file" || type === "directory") {
        const stat = statSync(value);
        if (type === "file" ? !stat.isFile() : !stat.isDirectory()) throw new Error(`Percorso non valido: ${key}`);
      }
      output[key] = value;
    }
  }
  return output;
}
