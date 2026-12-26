import { configuredMcpServers, normalizeMcpConfig, saveMcpCandidates, setMcpServer, type McpConnectionConfig } from "../mcp/config.js";
import { recordOrEmpty } from "../core/values.js";
import type { tr as Translate } from "./i18n.js";

export const MAX_MCP_JSON_BYTES = 256 * 1024;

export interface McpAddIo {
  readonly env: NodeJS.ProcessEnv;
  readonly tr: typeof Translate;
  readonly write: (text: string) => void;
  readonly read: () => Promise<string | null>;
}

const NAME = /^[\w.-]{1,100}$/;
const RESERVED = ["__proto__", "constructor", "prototype"];

export async function readPipedText(input: AsyncIterable<Buffer | string> & { readonly isTTY?: boolean }, limit = MAX_MCP_JSON_BYTES): Promise<string | null> {
  if (input.isTTY) return null;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of input) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > limit) throw new RangeError("input");
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function serverEntry(value: unknown, name: string): unknown {
  const wrapped = recordOrEmpty(recordOrEmpty(value)["mcpServers"]);
  const names = Object.keys(wrapped);
  if (!names.length) return value;
  return Object.hasOwn(wrapped, name) ? wrapped[name] : names.length === 1 ? wrapped[names[0]!] : undefined;
}

function parseServer(text: string, name: string): McpConnectionConfig | null {
  try { return normalizeMcpConfig(serverEntry(JSON.parse(text), name)); }
  catch { return null; }
}

export function hasPlainSecrets(config: McpConnectionConfig): boolean {
  return [...Object.values(config.headers ?? {}), ...Object.values(config.env ?? {})].some(value => value.trim() !== "" && !/\$\{[^}]+\}/.test(value));
}

export async function runMcpAddCommand(args: readonly string[], io: McpAddIo): Promise<number> {
  const { env, tr, write } = io;
  const flags = args.filter(arg => arg.startsWith("-")), names = args.filter(arg => !arg.startsWith("-"));
  const replace = flags.includes("--replace");
  if (names.length !== 1 || flags.some(flag => flag !== "--replace")) {
    write(tr("Uso: talos mcp add-json <nome> [--replace], con la configurazione JSON in ingresso. Esempio: comando | talos mcp add-json github",
      "Usage: talos mcp add-json <name> [--replace], with the JSON configuration on standard input. Example: command | talos mcp add-json github"));
    return 2;
  }
  const name = names[0]!;
  if (!NAME.test(name) || RESERVED.includes(name)) {
    write(tr("Nome del server non valido: usa lettere, numeri, punto, trattino o trattino basso.", "Invalid server name: use letters, numbers, dot, hyphen or underscore."));
    return 2;
  }
  let text: string | null;
  try { text = await io.read(); }
  catch { write(tr("La configurazione in ingresso è troppo grande o non leggibile.", "The configuration on standard input is too large or cannot be read.")); return 2; }
  if (!text?.trim()) {
    write(tr("Manca la configurazione: passala da un altro programma o da un file, per esempio talos mcp add-json {name} < server.json", "The configuration is missing: pass it from another program or a file, for example talos mcp add-json {name} < server.json", { name }));
    return 2;
  }
  const config = parseServer(text, name);
  if (!config) {
    write(tr("Configurazione non valida: serve un oggetto JSON con command e args oppure con url. Il contenuto non viene mostrato perché può contenere segreti.",
      "Invalid configuration: a JSON object with command and args, or with url, is required. Its content is not shown because it may contain secrets."));
    return 2;
  }
  try {
    const existed = Object.hasOwn(configuredMcpServers(env), name);
    if (replace) setMcpServer(env, name, config);
    else if (saveMcpCandidates(env, [{ name, config, source: "stdin" }]).conflicts.length) {
      write(tr("Esiste già un server con il nome {name}: non è stato cambiato. Aggiungi --replace per sostituirlo.", "A server named {name} already exists: it was not changed. Add --replace to replace it.", { name }));
      return 1;
    }
    write(existed ? tr("Server MCP {name} sostituito.", "MCP server {name} replaced.", { name }) : tr("Server MCP {name} aggiunto.", "MCP server {name} added.", { name }));
  } catch {
    write(tr("Il file dei server MCP di Talos non è leggibile o scrivibile: correggilo e riprova.", "The Talos MCP server file cannot be read or written: fix it and try again."));
    return 1;
  }
  if (hasPlainSecrets(config)) write(tr("Nota: alcuni header o variabili sono salvati come testo. Per i segreti scrivi ${VARIABLE_NAME} al posto del valore.",
    "Note: some headers or variables are saved as plain text. For secrets, write ${VARIABLE_NAME} instead of the value."));
  write(tr("Il collegamento avviene al prossimo avvio di Talos o da /mcp.", "It connects the next time Talos starts, or from /mcp."));
  return 0;
}
