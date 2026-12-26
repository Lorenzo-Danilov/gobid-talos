import { spawn } from "node:child_process";
import { dimensioni, MAX_BYTES, MAX_LATO_PX, ridimensionaA } from "./image-limits.js";
import { prepareSandboxProcess } from "./sandbox-network.js";
import type { ContentPart, ToolContext } from "./types.js";

export const MAX_SOURCE_IMAGE_BYTES = 64 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
const STEPS = [1, 0.7, 0.5, 0.35];

export interface ShrunkImage { readonly bytes: Buffer; readonly mime: string; readonly note: string }
export type ImageProgram = (command: string, args: readonly string[], input: Buffer, ctx: ToolContext) => Promise<Buffer | undefined>;

export const runImageProgram: ImageProgram = async (command, args, input, ctx) => {
  const sandbox = await prepareSandboxProcess(command, args, ctx);
  try {
    return await new Promise<Buffer | undefined>(resolve => {
      const out: Buffer[] = [];
      let size = 0;
      const child = spawn(sandbox.command, [...sandbox.args], { cwd: ctx.cwd, env: sandbox.env, windowsHide: true, stdio: ["pipe", "pipe", "ignore", ...sandbox.extraFds] });
      const stop = () => { child.kill("SIGKILL"); }, timer = setTimeout(stop, TIMEOUT_MS);
      const end = (value: Buffer | undefined) => { clearTimeout(timer); ctx.signal.removeEventListener("abort", stop); resolve(value); };
      child.stdout!.on("data", (piece: Buffer) => { out.push(piece); size += piece.length; if (size > MAX_SOURCE_IMAGE_BYTES) stop(); });
      child.on("error", () => end(undefined));
      child.on("close", code => end(code === 0 && size ? Buffer.concat(out) : undefined));
      ctx.signal.addEventListener("abort", stop, { once: true });
      child.stdin!.on("error", () => {});
      child.stdin!.end(input);
      if (ctx.signal.aborted) stop();
    });
  } finally { sandbox.cleanup(); }
};

async function withPrograms(bytes: Buffer, format: "png" | "jpeg" | "webp", width: number, height: number, ctx: ToolContext, run: ImageProgram): Promise<Buffer | undefined> {
  const png = format !== "jpeg", box = `${width}x${height}`;
  const magick = [`${format}:-[0]`, "-auto-orient", "-resize", box, "-strip", ...(png ? ["png:-"] : ["-quality", "85", "jpeg:-"])];
  const attempts: readonly (readonly [string, readonly string[]])[] = [
    ["ffmpeg", ["-nostdin", "-v", "error", "-f", `${format}_pipe`, "-i", "pipe:0", "-frames:v", "1", "-vf", `scale=${width}:${height}:force_original_aspect_ratio=decrease:flags=area`,
      "-f", "image2pipe", ...(png ? ["-c:v", "png"] : ["-c:v", "mjpeg", "-q:v", "3"]), "pipe:1"]],
    ["magick", magick], ...(process.platform === "win32" ? [] : [["convert", magick] as const]),
  ];
  for (const [command, args] of attempts) {
    const out = await run(command, args, bytes, ctx);
    ctx.signal.throwIfAborted();
    if (out && dimensioni(out)?.formato === (png ? "png" : "jpeg")) return out;
  }
  return undefined;
}

export function imageTooLarge(bytes: Buffer): boolean {
  const size = dimensioni(bytes);
  return bytes.length > MAX_BYTES || size !== null && Math.max(size.larghezza, size.altezza) > MAX_LATO_PX;
}

export async function shrinkImage(bytes: Buffer, ctx: ToolContext, run: ImageProgram = runImageProgram): Promise<ShrunkImage | undefined> {
  const size = dimensioni(bytes);
  if (!size || size.formato === "gif" || bytes.length > MAX_SOURCE_IMAGE_BYTES || size.formato === "webp" && bytes.subarray(0, 64).includes("ANIM")) return undefined;
  const { formato: format } = size, first = ridimensionaA(size), { shrinkPng } = await import("./png-shrink.js");
  for (const step of STEPS) {
    const width = Math.max(1, Math.round(first.larghezza * step)), height = Math.max(1, Math.round(first.altezza * step));
    const out = (format === "png" ? await shrinkPng(bytes, { width, height }, ctx.signal).catch(error => { ctx.signal.throwIfAborted(); void error; return undefined; }) : undefined)
      ?? await withPrograms(bytes, format, width, height, ctx, run);
    if (!out) return undefined;
    const now = dimensioni(out)!;
    if (out.length <= MAX_BYTES) return { bytes: out, mime: format === "jpeg" ? "image/jpeg" : "image/png",
      note: `ridotta da ${size.larghezza}×${size.altezza} a ${now.larghezza}×${now.altezza} pixel per il modello, il file non cambia` };
  }
  return undefined;
}

export async function shrinkPromptImages(parts: readonly ContentPart[], ctx: ToolContext, shrunkTo: (label: string) => void = () => {}, run?: ImageProgram): Promise<readonly ContentPart[]> {
  return Promise.all(parts.map(async part => {
    if (part.type !== "image") return part;
    const bytes = Buffer.from(part.data, "base64"), shrunk = imageTooLarge(bytes) ? await shrinkImage(bytes, ctx, run) : undefined;
    if (!shrunk) return part;
    shrunkTo(`${part.source ?? part.filename ?? "immagine"} ${shrunk.note}`);
    return { ...part, mime: shrunk.mime, data: shrunk.bytes.toString("base64") };
  }));
}
