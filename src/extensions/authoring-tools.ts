import { errorText } from "../core/values.js";
import {existsSync} from "node:fs";
import {readFile, stat} from "node:fs/promises";
import {join, basename} from "node:path";
import {randomUUID} from "node:crypto";
import type {ToolContext, ToolResultPart} from "../core/types.js";
import {invokeToolCall} from "../core/tool-executor.js";
import {safeToolPath} from "../tools/builtin.js";
import type {ToolRegistry} from "../tools/registry.js";
import type {ExtensionHost, ExtensionInfo} from "./loader.js";

const MAX_SOURCE = 256_000;
function filename(value: unknown): string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}(?:\.(?:ts|js|mjs))?$/.test(value)) throw new Error("Nome estensione non valido; usa un nome semplice senza cartelle");
  return /\.(ts|js|mjs)$/.test(value) ? value : value + ".mjs";
}
function parseScope(value: unknown): "project" | "user" {
  if (value === undefined || value === "project") return "project";
  if (value === "user") return "user";
  throw new Error("Scope estensione non valido");
}
const errorResult = (error: unknown) => ({output: errorText(error), isError: true});
const report = (entry: ExtensionInfo) => ({output: JSON.stringify({id: entry.id, path: entry.path, scope: entry.scope,
  loaded: entry.loaded, enabled: entry.enabled, tools: entry.tools, commands: entry.commands,
  ...(entry.shadowedBy ? {shadowedBy: entry.shadowedBy} : {}), ...(entry.error ? {error: entry.error} : {})}), ...(entry.error ? {isError: true} : {})});

export function registerExtensionAuthoringTools(tools: ToolRegistry, host: ExtensionHost): void {
  const save = async (path: string, code: string, ctx: ToolContext): Promise<ToolResultPart> => {
    if (existsSync(path)) throw new Error("L’estensione esiste già: modifica il file con edit_file/write_file e usa extensions_load per ricaricarla");
    return invokeToolCall({type: "tool_call", id: "extension-write-" + randomUUID(), name: "write_file", input: {path, content: code}}, {...ctx, tools});
  };
  const activate = async (name: string, scope: "project" | "user", ctx: ToolContext) => {
    const path = await safeToolPath(ctx, join(host.extensionDirectory(scope), name), "read");
    if (!await ctx.confirm("extensions_load", `Carica ed esegui l’estensione nativa ${path} (${scope})`, ctx.signal)) throw new Error("Caricamento estensione non autorizzato");
    ctx.signal.throwIfAborted(); ctx.revalidatePermissionCall?.();
    await safeToolPath(ctx, path, "read");
    return host.reloadFile(name, scope);
  };
  const scopeSchema = {type: "string", enum: ["project", "user"], default: "project"};
  tools.register({name: "extensions_create", capabilities: ["extensions.create"], continuations: ["extensions_load", "extensions_inspect"], execution: "serial",
    description: "Preferisci skill_create con extensions, che tiene insieme istruzioni, strumenti e workflow. Crea direttamente una estensione nativa Talos nel progetto (.talos/extensions), senza plugin o manifest. code è un modulo JS/TS con export default function(api); api.registerTool({name,description,schema,handler}) può registrare più tool; handler riceve (input,ctx) e restituisce testo oppure {output,media,isError}. activate=true carica subito con consenso, altrimenti usa extensions_load dopo aver implementato/verificato il file. scope=user salva globalmente. Non sovrascrive file esistenti.",
    schema: {type: "object", properties: {name: {type: "string"}, code: {type: "string", maxLength: MAX_SOURCE}, scope: scopeSchema, activate: {type: "boolean", default: false}}, required: ["name", "code"], additionalProperties: false},
    handler: async (input, ctx) => {
      try {
        const name = filename(input["name"]), scope = parseScope(input["scope"]), code = input["code"];
        if (typeof code !== "string" || !code.trim() || Buffer.byteLength(code) > MAX_SOURCE) throw new Error("Codice estensione vuoto o oltre 256 KB");
        const path = join(host.extensionDirectory(scope), name), result = await save(path, code, ctx);
        if (result.isError) return result;
        if (input["activate"] === true) return report(await activate(name, scope, ctx));
        return {output: JSON.stringify({created: true, path, scope, loaded: false, next: {tool: "extensions_load", args: {name, scope}}})};
      } catch (error) { return errorResult(error); }
    }}, true);
  tools.register({name: "extensions_load", capabilities: ["extensions.load"], continuations: ["extensions_inspect"], execution: "serial",
    description: "Carica o ricarica un file estensione nativo in .talos/extensions del progetto, oppure nella cartella globale con scope=user. Applica i tool alla sessione corrente senza riavvio. Restituisce registrazioni effettive ed errori; caricamento fallito rimuove le registrazioni parziali. Esegue codice e richiede consenso. Per ispezionare senza eseguire usa extensions_inspect.",
    schema: {type: "object", properties: {name: {type: "string"}, scope: scopeSchema}, required: ["name"], additionalProperties: false},
    handler: async (input, ctx) => {try {return report(await activate(filename(input["name"]), parseScope(input["scope"]), ctx));} catch (error) {return errorResult(error);}}}, true);
  tools.register({name: "extensions_promote", capabilities: ["extensions.promote"], continuations: ["extensions_load", "extensions_inspect"], execution: "serial",
    description: "Copia un’estensione nativa autonoma dal progetto alla cartella globale Talos, senza plugin e conservando l’originale. Non sovrascrive file globali. I moduli con import relativi richiedono prima di rendere autonomo il codice. Alla prossima apertura è disponibile negli altri progetti; in quello corrente la copia locale ha precedenza.",
    schema: {type: "object", properties: {name: {type: "string"}}, required: ["name"], additionalProperties: false},
    handler: async (input, ctx) => {
      try {
        const name = filename(input["name"]), source = await safeToolPath(ctx, join(host.extensionDirectory("project"), name), "read");
        if ((await stat(source)).size > MAX_SOURCE) throw new Error("Estensione oltre 256 KB");
        const code = await readFile(source, "utf8");
        if (Buffer.byteLength(code) > MAX_SOURCE) throw new Error("Estensione oltre 256 KB");
        if (/(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)["']\.{1,2}\//.test(code)) throw new Error("L’estensione importa file relativi: rendi autonomo il modulo prima di promuoverlo");
        const path = join(host.extensionDirectory("user"), basename(name));
        if (!await ctx.confirm("extensions_promote", `Copia ${source} in ${path}; il codice sarà disponibile negli altri progetti`, ctx.signal)) throw new Error("Promozione estensione non autorizzata");
        ctx.signal.throwIfAborted(); ctx.revalidatePermissionCall?.();
        const result = await save(path, code, ctx); if (result.isError) return result;
        return {output: JSON.stringify({promoted: true, source, path, scope: "user", sourcePreserved: true, next: {tool: "extensions_load", args: {name, scope: "user"}}})};
      } catch (error) {return errorResult(error);}
    }}, true);
}
