import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { inflateRawSync } from "node:zlib";

const MAX_ARCHIVE = 100 * 1024 * 1024, MAX_CONTENT = 300 * 1024 * 1024, MAX_FILES = 50_000, MAX_REDIRECTS = 5, DOWNLOAD_MS = 60_000;
const END = 0x06054b50, ENTRY = 0x02014b50, LOCAL = 0x04034b50, LINK = 0o120000, KIND = 0o170000;

function endOfArchive(data: Buffer): number {
  for (let at = data.length - 22; at >= Math.max(0, data.length - 22 - 0xffff); at--) if (data.readUInt32LE(at) === END) return at;
  throw new Error("fine dell'archivio non trovata");
}

function safeName(raw: string): string {
  const name = raw.replace(/\\/g, "/");
  if (!name || name.startsWith("/") || /^[a-z]:/i.test(name) || name.includes("\0") || name.split("/").includes("..")) throw new Error(`percorso non ammesso: ${raw}`);
  return name;
}

export function extractZip(data: Buffer, target: string): void {
  const end = endOfArchive(data), count = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16), total = 0;
  if (count > MAX_FILES || count === 0xffff || at === 0xffffffff) throw new Error("troppi file");
  for (let index = 0; index < count; index++) {
    if (data.readUInt32LE(at) !== ENTRY) throw new Error("indice dell'archivio non valido");
    const flags = data.readUInt16LE(at + 8), method = data.readUInt16LE(at + 10), packed = data.readUInt32LE(at + 20), size = data.readUInt32LE(at + 24);
    const nameLength = data.readUInt16LE(at + 28), mode = data.readUInt32LE(at + 38) >>> 16, local = data.readUInt32LE(at + 42);
    const name = safeName(data.subarray(at + 46, at + 46 + nameLength).toString("utf8"));
    at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
    if (name.endsWith("/")) { mkdirSync(join(target, name), { recursive: true, mode: 0o700 }); continue; }
    if ((mode & KIND) === LINK) throw new Error(`collegamento non ammesso: ${name}`);
    if (flags & 1) throw new Error("archivio protetto da password");
    if (method !== 0 && method !== 8) throw new Error(`compressione non supportata: ${name}`);
    if ((total += size) > MAX_CONTENT) throw new Error("contenuto troppo grande");
    if (data.readUInt32LE(local) !== LOCAL) throw new Error(`file non valido: ${name}`);
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28), content = data.subarray(start, start + packed);
    const plain = method === 0 ? content : inflateRawSync(content, { maxOutputLength: Math.max(1, size) });
    if (plain.length !== size) throw new Error(`file incompleto: ${name}`);
    const file = join(target, name);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, plain, { flag: "wx", mode: mode & 0o111 ? 0o700 : 0o600 });
  }
}

async function download(address: string, signal: AbortSignal | undefined): Promise<Buffer> {
  const limit = AbortSignal.timeout(DOWNLOAD_MS), bound = signal ? AbortSignal.any([signal, limit]) : limit;
  let url = new URL(address);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (url.protocol !== "https:") throw new Error("serve un indirizzo https");
    const response = await fetch(url, { redirect: "manual", signal: bound }), next = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && next) { url = new URL(next, url); continue; }
    if (!response.ok || !response.body) throw new Error(`il sito ha risposto ${response.status}`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) { if ((size += chunk.length) > MAX_ARCHIVE) throw new Error("archivio troppo grande"); chunks.push(chunk); }
    return Buffer.concat(chunks);
  }
  throw new Error("troppi rinvii");
}

export function isZipSource(source: string): boolean {
  return /\.zip$/i.test(source);
}

export async function prepareZipPlugin(source: string, signal?: AbortSignal): Promise<{ path: string; cleanup(): void }> {
  const dir = mkdtempSync(join(tmpdir(), "talos-plugin-zip-")), root = join(dir, "source"), cleanup = (): void => rmSync(dir, { recursive: true, force: true });
  try {
    if (!/^https?:\/\//.test(source) && statSync(source).size > MAX_ARCHIVE) throw new Error("archivio troppo grande");
    const data = /^https?:\/\//.test(source) ? await download(source, signal) : readFileSync(source);
    mkdirSync(root, { mode: 0o700 });
    extractZip(data, root);
    const names = readdirSync(root).filter(name => name !== "__MACOSX"), only = names.length === 1 ? join(root, names[0]!) : "";
    return { path: only && !names[0]!.startsWith(".") && statSync(only).isDirectory() ? only : root, cleanup };
  } catch (error) { cleanup(); throw new Error(`Archivio .zip non valido: ${(error as Error).message}`); }
}
