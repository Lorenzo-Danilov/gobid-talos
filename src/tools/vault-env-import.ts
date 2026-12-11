import type { Tool, ToolContext } from "../core/types.js";
import { ProjectVault, vaultName, type VaultImportItem } from "../core/project-vault.js";
import { dotenvFileValues, usableVaultValue, type VaultSource } from "../core/vault-env-links.js";

const KEY = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const ALLOWED = ["from", "path", "names", "prefix", "link", "overwrite", "reason"];

function stringList(value: unknown, field: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.length || value.length > 100 || value.some(item => typeof item !== "string" || !KEY.test(item))) {
    throw new Error(`${field} deve essere un elenco di 1-100 nomi di variabile (lettere, numeri, underscore).`);
  }
  return [...new Set(value as string[])];
}

async function collect(input: Record<string, unknown>, ctx: ToolContext): Promise<{ readonly label: string; readonly found: ReadonlyMap<string, { value: string; source: VaultSource }>; readonly missing: readonly string[] }> {
  const names = stringList(input["names"], "names");
  const found = new Map<string, { value: string; source: VaultSource }>(), missing: string[] = [];
  if (input["from"] === "process") {
    if (!names) throw new Error("Con from=process indica names: le variabili d'ambiente da importare.");
    const env = ctx.env ?? process.env;
    for (const key of names) {
      const value = env[key];
      if (usableVaultValue(value)) found.set(key, { value, source: { kind: "process", key } }); else missing.push(key);
    }
    return { label: "ambiente di Talos", found, missing };
  }
  const raw = typeof input["path"] === "string" && input["path"].trim() ? input["path"].trim() : ".env";
  const { safeToolPath } = await import("./builtin.js");
  const path = await safeToolPath(ctx, raw, "read");
  const values = dotenvFileValues(path);
  if (!values) throw new Error(`File ${raw} non leggibile o oltre 1 MiB.`);
  for (const key of names ?? Object.keys(values)) {
    const value = values[key];
    if (usableVaultValue(value)) found.set(key, { value, source: { kind: "file", path, key } }); else missing.push(key);
  }
  return { label: raw, found, missing };
}

export const vaultEnvImportTool: Tool = {
  name: "vault_env_import",
  description: "Crea o aggiorna il vault env del progetto: importa variabili da un file .env del progetto (from=file, path default .env) o dall'ambiente di Talos (from=process con names) senza che i valori passino dalla chat, dai comandi o dai log. Restituisce solo i nomi. Con link=true (default) ogni voce resta collegata alla sua origine: a ogni uso (vault_env in bash/write_file, vault_secret nel computer use) il valore si rilegge dal file o dall'ambiente, quindi una modifica fatta anche un secondo prima e' gia' attiva. names limita le chiavi, prefix rinomina le voci nel vault (es. STAGING_). Una voce di categoria secret con lo stesso nome si sostituisce solo con overwrite=true. Usalo invece di chiedere all'utente di copiare i segreti a mano.",
  execution: "serial",
  schema: { type: "object", additionalProperties: false, properties: {
    from: { type: "string", enum: ["file", "process"], description: "Origine: file .env del progetto (default) o variabili d'ambiente di Talos." },
    path: { type: "string", description: "File .env da importare, relativo alla cartella del progetto. Default .env." },
    names: { type: "array", items: { type: "string" }, description: "Chiavi da importare; default tutte le chiavi con un valore del file. Obbligatorio con from=process." },
    prefix: { type: "string", pattern: "^[A-Za-z_][A-Za-z0-9_]{0,63}$", description: "Prefisso dei nomi nel vault, es. STAGING_." },
    link: { type: "boolean", description: "Default true: rilegge il valore dall'origine a ogni uso. false salva una copia fissa." },
    overwrite: { type: "boolean", description: "Sostituisce anche voci di categoria secret con lo stesso nome." },
    reason: { type: "string", maxLength: 160, description: "Breve scopo, mostrato nella conferma." },
  } },
  handler: async (input, ctx) => {
    if (Object.keys(input).some(key => !ALLOWED.includes(key))) throw new Error(`vault_env_import accetta solo ${ALLOWED.join(", ")}; mai valori.`);
    if (input["from"] !== undefined && input["from"] !== "file" && input["from"] !== "process") throw new Error("from deve essere file o process.");
    if (input["reason"] !== undefined && (typeof input["reason"] !== "string" || input["reason"].length > 160)) throw new Error("reason deve essere un testo fino a 160 caratteri.");
    const prefix = input["prefix"] === undefined ? "" : String(input["prefix"]);
    if (prefix && !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(prefix)) throw new Error("prefix non valido: lettere, numeri e underscore.");
    const link = input["link"] !== false;
    const { label, found, missing } = await collect(input, ctx);
    const vault = new ProjectVault(ctx.cwd, ctx.env ?? process.env);
    const existing = new Map(vault.entries().map(entry => [entry.name, entry]));
    const items: VaultImportItem[] = [], skipped: { name: string; reason: string }[] = missing.map(name => ({ name, reason: "assente o vuota" }));
    for (const [key, item] of found) {
      const name = vaultName(prefix + key);
      if (existing.get(name)?.category === "secret" && input["overwrite"] !== true) { skipped.push({ name, reason: "esiste come secret: serve overwrite=true" }); continue; }
      items.push({ name, value: item.value, ...(link ? { source: item.source } : {}) });
    }
    if (!items.length) {
      const metadata = { status: "nothing", category: "env", source: label, imported: [], skipped };
      return { isError: true, output: JSON.stringify(metadata), structuredContent: metadata };
    }
    const detail = `Importa nel vault env del progetto ${items.length} variabil${items.length === 1 ? "e" : "i"} da ${label}: ${items.map(item => item.name).join(", ")}.`
      + (link ? "\nCollegate all'origine: a ogni uso il valore si rilegge, anche se cambia dopo." : "\nCopia fissa del valore attuale.")
      + "\nI valori non compaiono in chat ne' nei log." + (input["reason"] ? "\nScopo: " + String(input["reason"]) : "");
    if (ctx.signal.aborted || !await ctx.confirm("vault_env_import", detail, ctx.signal)) {
      return { isError: true, output: JSON.stringify({ status: "cancelled" }), structuredContent: { status: "cancelled" } };
    }
    vault.importEntries(items);
    const metadata = { status: "saved", category: "env", source: label, linked: link, imported: items.map(item => item.name), skipped };
    return { output: JSON.stringify(metadata), structuredContent: metadata };
  },
};
