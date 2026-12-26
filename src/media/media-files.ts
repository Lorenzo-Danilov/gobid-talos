import { existsSync } from "node:fs";
import { mkdir, open, writeFile } from "node:fs/promises";
import { dirname, extname } from "node:path";
import { boundedResponseText } from "../core/bounded-response.js";
import { getCredential } from "../core/credentials.js";
import { imageMimeOf } from "../core/image-mime.js";
import type { ToolContext } from "../core/types.js";
import { recordOrEmpty } from "../core/values.js";
import { readOpenRouterCreds } from "../providers/openrouter-auth.js";

export type MediaService = "openai" | "openrouter";
export type PathResolver = (ctx: ToolContext, path: string, mode: "read" | "write") => Promise<string>;
export interface MediaFile { readonly path: string; readonly mime: string; readonly bytes: Buffer }

export const MEDIA_URLS: Readonly<Record<MediaService, string>> = { openai: "https://api.openai.com/v1", openrouter: "https://openrouter.ai/api/v1" };
const MEGABYTE = 1024 * 1024;

export function mediaKey(env: NodeJS.ProcessEnv, service: MediaService): string {
  if (service === "openrouter") return readOpenRouterCreds(env)?.apiKey ?? getCredential(env, "openrouter")?.apiKey?.trim() ?? "";
  return (env["TALOS_OPENAI_API_KEY"]?.trim() || env["OPENAI_API_KEY"]?.trim() || getCredential(env, "openai")?.apiKey?.trim()) ?? "";
}

export function audioMime(bytes: Buffer): string | undefined {
  const text = (start: number, end: number) => bytes.toString("latin1", start, end);
  if (bytes.length < 12) return undefined;
  if (text(0, 4) === "RIFF" && text(8, 12) === "WAVE") return "audio/wav";
  if (text(0, 4) === "OggS") return "audio/ogg";
  if (text(0, 4) === "fLaC") return "audio/flac";
  if (text(0, 3) === "ID3" || bytes[0] === 0xff && (bytes[1]! & 0xe6) === 0xe2) return "audio/mpeg";
  if (text(4, 8) === "ftyp") return "audio/mp4";
  if (bytes.readUInt32BE(0) === 0x1a45dfa3) return "audio/webm";
  return undefined;
}

export function imageMime(bytes: Buffer): string | undefined {
  const mime = imageMimeOf(bytes.subarray(0, 18).toString("base64"), "");
  return ["image/png", "image/jpeg", "image/webp"].includes(mime) ? mime : undefined;
}

export async function readMediaFile(path: string, limitMegabytes: number, mimeOf: (bytes: Buffer) => string | undefined, kind: string): Promise<MediaFile> {
  const file = await open(path, "r");
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new Error(`Non è un file: ${path}`);
    if (info.size > limitMegabytes * MEGABYTE) throw new Error(`File troppo grande (massimo ${limitMegabytes} MB): ${path}`);
    const bytes = await file.readFile(), mime = mimeOf(bytes);
    if (!mime) throw new Error(`Il contenuto non è ${kind}: ${path}`);
    return { path, mime, bytes };
  } finally { await file.close(); }
}

export function dataUrl(file: MediaFile): string { return `data:${file.mime};base64,${file.bytes.toString("base64")}`; }

export async function confirmMedia(ctx: ToolContext, action: string, request: { readonly service: MediaService; readonly model: string; readonly text: string; readonly files: readonly string[]; readonly output?: string }): Promise<void> {
  const detail = [request.text, `Servizio esterno a pagamento: ${request.service} · ${request.model}`,
    ...(request.files.length ? ["File locali inviati al servizio:", ...request.files.map(file => "- " + file)] : []),
    ...(request.output ? [`Salva in: ${request.output}${existsSync(request.output) ? " (sostituisce il file esistente)" : ""}`] : [])].join("\n");
  if (!await ctx.confirm(action, detail, ctx.signal)) throw new Error("Operazione rifiutata dall'utente");
  ctx.signal.throwIfAborted();
}

export function safeDetail(text: string, key: string): string {
  return (key ? text.replaceAll(key, "***") : text).replace(/\p{Cc}+/gu, " ").trim().slice(0, 500);
}

export async function mediaError(response: Response, key: string, what: string): Promise<Error> {
  const body = await boundedResponseText(response, MEGABYTE).catch(() => "");
  let message = body;
  try { const error = recordOrEmpty(JSON.parse(body))["error"]; message = typeof error === "string" ? error : String(recordOrEmpty(error)["message"] ?? body); } catch { message = body; }
  return new Error(`${what} non riuscita (${response.status}): ${safeDetail(message, key) || "nessun dettaglio"}`);
}

export async function saveMedia(ctx: ToolContext, resolvePath: PathResolver, path: string, approved: string, bytes: Uint8Array): Promise<void> {
  ctx.signal.throwIfAborted();
  if (await resolvePath(ctx, path, "write") !== approved) throw new Error("Il percorso di destinazione è cambiato dopo l'approvazione");
  await mkdir(dirname(approved), { recursive: true });
  await writeFile(approved, bytes);
}

export function checkExtension(path: string, allowed: readonly string[]): void {
  const extension = extname(path).slice(1).toLowerCase();
  if (!allowed.includes(extension)) throw new Error(`Estensione del file di output non adatta al formato: usa .${allowed[0]}`);
}

export function textInput(input: Readonly<Record<string, unknown>>, name: string): string {
  const value = input[name];
  return typeof value === "string" ? value.trim() : "";
}

export function modelInput(value: string): string {
  if (!/^[A-Za-z0-9._:/-]{1,200}$/.test(value)) throw new Error("Nome del modello non valido");
  return value;
}
