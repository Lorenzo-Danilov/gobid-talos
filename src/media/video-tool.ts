import { trimmedField } from "../tools/input-fields.js";
import { boundedResponseBytes, boundedResponseText } from "../core/bounded-response.js";
import type { Tool, ToolContext } from "../core/types.js";
import { recordOrEmpty } from "../core/values.js";
import { MEDIA_URLS, checkExtension, confirmMedia, dataUrl, imageMime, mediaError, mediaKey, modelInput, readMediaFile, safeDetail, saveMedia, type PathResolver } from "./media-files.js";

const VIDEO_MODEL = "bytedance/seedance-2.6-flash", MAX_VIDEO = 500 * 1024 * 1024, POLL_MS = 10_000, MAX_POLLS = 180, MAX_POLL_FAILURES = 5, MAX_FRAME_MB = 15;
const VIDEO_ORIGINS = ["https://openrouter.ai", "https://eu.openrouter.ai", "https://us.openrouter.ai"];
const FINAL_FAILURES = ["failed", "cancelled", "expired"];
export interface VideoDeps { readonly fetcher?: typeof fetch; readonly pause?: (ms: number, signal: AbortSignal) => Promise<void> }

function pauseFor(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
  });
}

function jobInput(value: string): string {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(value)) throw new Error("Identificativo del video non valido");
  return value;
}

async function submit(input: Readonly<Record<string, unknown>>, ctx: ToolContext, resolvePath: PathResolver, output: string, key: string, fetcher: typeof fetch): Promise<string> {
  const env = ctx.env ?? process.env, prompt = trimmedField(input, "prompt"), duration = input["duration"], resolution = trimmedField(input, "resolution"), aspect = trimmedField(input, "aspect_ratio");
  if (!prompt) throw new Error("Prompt vuoto");
  if (duration !== undefined && (!Number.isInteger(duration) || Number(duration) < 1 || Number(duration) > 60)) throw new Error("duration deve essere in secondi, tra 1 e 60");
  if (resolution && !/^\d{3,4}p$|^[1248]K$/.test(resolution)) throw new Error("Valore non valido per resolution");
  if (aspect && !/^\d{1,2}:\d{1,2}$/.test(aspect)) throw new Error("Valore non valido per aspect_ratio");
  const model = modelInput(trimmedField(input, "model") || env["TALOS_VIDEO_MODEL"]?.trim() || VIDEO_MODEL);
  const frames: { readonly type: string; readonly path: string }[] = [];
  for (const type of ["first_frame", "last_frame"]) if (trimmedField(input, type)) frames.push({ type, path: await resolvePath(ctx, trimmedField(input, type), "read") });
  await confirmMedia(ctx, "video_generate", { service: "openrouter", model, text: `${prompt}${duration ? ` · ${duration} s` : ""}${resolution ? " · " + resolution : ""}`, files: frames.map(frame => frame.path), output });
  const images = [];
  for (const frame of frames) images.push({ type: "image_url", image_url: { url: dataUrl(await readMediaFile(frame.path, MAX_FRAME_MB, imageMime, "un'immagine png, jpeg o webp")) }, frame_type: frame.type });
  const response = await fetcher(MEDIA_URLS.openrouter + "/videos", { method: "POST", redirect: "error", signal: ctx.signal, headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, prompt, ...(duration !== undefined ? { duration } : {}), ...(resolution ? { resolution } : {}), ...(aspect ? { aspect_ratio: aspect } : {}),
      ...(typeof input["audio"] === "boolean" ? { generate_audio: input["audio"] } : {}), ...(images.length ? { frame_images: images } : {}) }) });
  if (!response.ok) throw await mediaError(response, key, "Generazione del video");
  return jobInput(String(recordOrEmpty(JSON.parse(await boundedResponseText(response, 1024 * 1024)))["id"] ?? ""));
}

function downloadUrl(body: Readonly<Record<string, unknown>>, job: string): string {
  const listed = body["unsigned_urls"], value: unknown = Array.isArray(listed) ? listed[0] : undefined;
  if (value === undefined) return `${MEDIA_URLS.openrouter}/videos/${job}/content?index=0`;
  const url = typeof value === "string" && URL.canParse(value) ? new URL(value) : undefined;
  if (!url || !VIDEO_ORIGINS.includes(url.origin) || url.username || url.password || !url.pathname.startsWith("/api/v1/videos/")) throw Object.assign(new Error("Il servizio ha indicato un indirizzo di download non riconosciuto"), { final: true });
  return url.href;
}

async function waitFor(job: string, ctx: ToolContext, key: string, fetcher: typeof fetch, pause: NonNullable<VideoDeps["pause"]>): Promise<string> {
  const started = Date.now();
  let failures = 0;
  for (let poll = 0; poll < MAX_POLLS; poll++) {
    ctx.signal.throwIfAborted();
    let status = "", detail = "", download = "";
    try {
      const response = await fetcher(`${MEDIA_URLS.openrouter}/videos/${job}`, { redirect: "error", signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)]), headers: { accept: "application/json", authorization: `Bearer ${key}` } });
      if (!response.ok) { const error = await mediaError(response, key, "Lettura dello stato del video"); if (response.status < 500 && response.status !== 429) throw Object.assign(error, { final: true }); throw error; }
      const body = recordOrEmpty(JSON.parse(await boundedResponseText(response, 1024 * 1024))), error = body["error"];
      status = String(body["status"] ?? ""); detail = safeDetail(typeof error === "string" ? error : String(recordOrEmpty(error)["message"] ?? ""), key); failures = 0;
      if (status === "completed") download = downloadUrl(body, job);
    } catch (error) {
      ctx.signal.throwIfAborted();
      if ((error as { final?: boolean }).final || ++failures >= MAX_POLL_FAILURES) throw new Error(`${(error as Error).message}. Per riprovare senza pagare di nuovo usa job_id=${job}`);
    }
    if (status === "completed") return download;
    if (FINAL_FAILURES.includes(status)) throw new Error(`Video non generato (${status})${detail ? ": " + detail : ""}`);
    ctx.onToolOutput?.(`Video ${job}: ${status === "pending" ? "in coda" : status === "in_progress" ? "in lavorazione" : "in attesa di risposta"}, ${Math.round((Date.now() - started) / 1000)} s\n`);
    await pause(POLL_MS, ctx.signal);
  }
  throw new Error(`Il video non è ancora pronto. Riprendi più tardi con job_id=${job}`);
}

export function videoTool(resolvePath: PathResolver, deps: VideoDeps = {}): Tool {
  const pause = deps.pause ?? pauseFor;
  return {
    name: "video_generate", capabilities: ["video.generate"], execution: "serial",
    description: "Genera un video da un prompt con OpenRouter, mostra l'avanzamento e salva il file mp4 nel workspace. Può richiedere diversi minuti e costa più di un'immagine: usalo solo se l'utente chiede un video. Con job_id riprende un video già ordinato senza ordinarne un altro. Richiede conferma.",
    schema: { type: "object", properties: { prompt: { type: "string" }, path: { type: "string", description: "File di output (default: video-<ts>.mp4)" }, duration: { type: "integer", description: "Secondi, secondo il modello" },
      resolution: { type: "string", description: "Es. 720p, 1080p" }, aspect_ratio: { type: "string", description: "Es. 16:9" }, first_frame: { type: "string", description: "Immagine locale iniziale, inviata al servizio" },
      last_frame: { type: "string", description: "Immagine locale finale, inviata al servizio" }, audio: { type: "boolean" }, model: { type: "string" }, job_id: { type: "string", description: "Video già ordinato da riprendere" } } },
    handler: async (input, ctx) => {
      const key = mediaKey(ctx.env ?? process.env, "openrouter"), fetcher = deps.fetcher ?? fetch;
      if (!key) throw new Error("Nessuna chiave per i video: imposta OPENROUTER_API_KEY");
      const path = trimmedField(input, "path") || `video-${Date.now()}.mp4`, resumed = trimmedField(input, "job_id");
      checkExtension(path, ["mp4"]);
      const output = await resolvePath(ctx, path, "write");
      if (resumed) await confirmMedia(ctx, "video_generate", { service: "openrouter", model: "video già ordinato", text: "Riprende il video " + jobInput(resumed), files: [], output });
      const job = resumed || await submit(input, ctx, resolvePath, output, key, fetcher);
      ctx.onToolOutput?.(`Video ordinato: ${job}\n`);
      const download = await waitFor(job, ctx, key, fetcher, pause);
      try {
        const response = await fetcher(download, { redirect: "error", signal: ctx.signal, headers: { authorization: `Bearer ${key}` } });
        if (!response.ok) throw await mediaError(response, key, "Scaricamento del video");
        const bytes = await boundedResponseBytes(response, MAX_VIDEO);
        if (Buffer.from(bytes.subarray(4, 8)).toString("latin1") !== "ftyp") throw new Error("La risposta non contiene un video mp4");
        await saveMedia(ctx, resolvePath, path, output, bytes);
        return `video generato: ${path} (${bytes.length} byte)`;
      } catch (error) {
        ctx.signal.throwIfAborted();
        throw new Error(`${(error as Error).message}. Il video è pronto: riprendilo con job_id=${job}`);
      }
    },
  };
}
