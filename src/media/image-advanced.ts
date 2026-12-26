import { trimmedField } from "../tools/input-fields.js";
import { boundedResponseText } from "../core/bounded-response.js";
import type { ToolContext } from "../core/types.js";
import { recordOrEmpty } from "../core/values.js";
import { MEDIA_URLS, checkExtension, confirmMedia, dataUrl, imageMime, mediaError, mediaKey, modelInput, readMediaFile, saveMedia, type MediaService, type PathResolver } from "./media-files.js";

export const MAX_REFERENCES = 16;
const MAX_REFERENCE_MB = 15, MAX_TOTAL_BYTES = 50 * 1024 * 1024, MAX_RESPONSE = 128 * 1024 * 1024;
const FORMATS: Readonly<Record<string, readonly string[]>> = { png: ["png"], webp: ["webp"], jpeg: ["jpg", "jpeg"] };
const DEFAULT_MODELS: Readonly<Record<MediaService, string>> = { openai: "gpt-image-2.6-sunburst", openrouter: "minimax/minimax-h3-image" };
const OPTIONS = ["references", "format", "resolution", "aspect_ratio", "quality", "model", "provider"] as const;

export const ADVANCED_IMAGE_PROPERTIES = {
  references: { type: "array", items: { type: "string" }, maxItems: MAX_REFERENCES, description: "Immagini locali di riferimento (png, jpeg, webp), massimo 16: vengono inviate al servizio" },
  format: { type: "string", enum: Object.keys(FORMATS), description: "Formato del file" },
  resolution: { type: "string", description: "Solo OpenRouter: 1K, 2K, 4K secondo il modello" },
  aspect_ratio: { type: "string", description: "Solo OpenRouter: es. 16:9" },
  quality: { type: "string", enum: ["auto", "low", "medium", "high", "xhigh", "max"] },
  provider: { type: "string", enum: ["openai", "openrouter"], description: "Default: openai se ha una chiave" },
  model: { type: "string", description: "Modello del servizio scelto" },
} as const;

export function wantsAdvancedImage(input: Readonly<Record<string, unknown>>, env: NodeJS.ProcessEnv): boolean {
  if (OPTIONS.some(name => Array.isArray(input[name]) ? (input[name] as unknown[]).length > 0 : trimmedField(input, name) !== "")) return true;
  return !(env["TALOS_OPENAI_API_KEY"] ?? env["OPENAI_API_KEY"] ?? "").trim() && mediaKey(env, "openrouter") !== "";
}

function chooseService(requested: string, env: NodeJS.ProcessEnv): MediaService {
  if (requested && requested !== "openai" && requested !== "openrouter") throw new Error("provider deve essere openai oppure openrouter");
  const service: MediaService = requested ? requested as MediaService : mediaKey(env, "openai") ? "openai" : "openrouter";
  if (!mediaKey(env, service)) throw new Error(`Nessuna chiave per ${service}: imposta ${service === "openai" ? "OPENAI_API_KEY" : "OPENROUTER_API_KEY"}`);
  return service;
}

function references(value: unknown): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_REFERENCES || value.some(item => typeof item !== "string" || !item.trim())) throw new Error(`references deve essere un elenco di massimo ${MAX_REFERENCES} file`);
  return value as string[];
}

function matching(value: string, pattern: RegExp, name: string): string {
  if (value && !pattern.test(value)) throw new Error(`Valore non valido per ${name}`);
  return value;
}

export async function generateAdvancedImage(input: Readonly<Record<string, unknown>>, ctx: ToolContext, resolvePath: PathResolver, fetcher: typeof fetch = fetch): Promise<string> {
  const env = ctx.env ?? process.env, prompt = trimmedField(input, "prompt");
  if (!prompt) throw new Error("Prompt vuoto");
  const service = chooseService(trimmedField(input, "provider"), env), key = mediaKey(env, service), requestedFormat = trimmedField(input, "format");
  if (requestedFormat && !Object.hasOwn(FORMATS, requestedFormat)) throw new Error("format deve essere png, webp o jpeg");
  const path = trimmedField(input, "path") || `generated-${Date.now()}.${requestedFormat || "png"}`;
  if (requestedFormat) checkExtension(path, FORMATS[requestedFormat]!);
  const size = matching(trimmedField(input, "size"), /^(?:auto|\d{2,5}x\d{2,5})$/, "size"), resolution = matching(trimmedField(input, "resolution"), /^[\d.]{1,4}K?$/, "resolution");
  const aspect = matching(trimmedField(input, "aspect_ratio"), /^\d{1,2}:\d{1,2}$/, "aspect_ratio"), quality = matching(trimmedField(input, "quality"), /^(?:auto|low|medium|high|xhigh|max)$/, "quality");
  if (service === "openai" && (resolution || aspect)) throw new Error("Con OpenAI indica size (es. 1536x1024) al posto di resolution e aspect_ratio");
  const model = modelInput(trimmedField(input, "model") || env[service === "openai" ? "TALOS_IMAGE_MODEL" : "TALOS_OPENROUTER_IMAGE_MODEL"]?.trim() || DEFAULT_MODELS[service]);
  const output = await resolvePath(ctx, path, "write"), files: string[] = [];
  for (const item of references(input["references"])) files.push(await resolvePath(ctx, item, "read"));
  await confirmMedia(ctx, "image_generate", { service, model, text: prompt, files, output });
  const images = [];
  let total = 0;
  for (const file of files) {
    const image = await readMediaFile(file, MAX_REFERENCE_MB, imageMime, "un'immagine png, jpeg o webp");
    total += image.bytes.length;
    if (total > MAX_TOTAL_BYTES) throw new Error("Le immagini di riferimento superano 50 MB in totale");
    images.push(dataUrl(image));
  }
  const common = { model, prompt, n: 1, ...(size ? { size } : {}), ...(quality ? { quality } : {}), ...(requestedFormat ? { output_format: requestedFormat } : {}) };
  const base = service === "openai" ? (env["TALOS_IMAGE_BASE_URL"]?.trim() || MEDIA_URLS.openai).replace(/\/$/, "") : MEDIA_URLS.openrouter;
  const url = service === "openrouter" ? base + "/images" : base + (images.length ? "/images/edits" : "/images/generations");
  const body = service === "openai" ? { ...common, ...(images.length ? { images: images.map(image_url => ({ image_url })) } : {}) }
    : { ...common, response_format: "b64_json", ...(resolution ? { resolution } : {}), ...(aspect ? { aspect_ratio: aspect } : {}),
      ...(images.length ? { input_references: images.map(image => ({ type: "image_url", image_url: { url: image } })) } : {}) };
  ctx.onToolOutput?.(`Immagine in lavorazione con ${model}...\n`);
  const response = await fetcher(url, { method: "POST", redirect: "error", signal: ctx.signal, headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
  if (!response.ok) throw await mediaError(response, key, "Generazione dell'immagine");
  const data = recordOrEmpty(JSON.parse(await boundedResponseText(response, MAX_RESPONSE)))["data"], encoded = recordOrEmpty(Array.isArray(data) ? data[0] : undefined)["b64_json"];
  if (typeof encoded !== "string" || !encoded) throw new Error("Risposta senza immagine");
  const bytes = Buffer.from(encoded, "base64"), mime = imageMime(bytes);
  if (!mime) throw new Error("La risposta non contiene un'immagine png, jpeg o webp");
  await saveMedia(ctx, resolvePath, path, output, bytes);
  const expected = "image/" + (requestedFormat || "png");
  return `immagine generata: ${path} (${bytes.length} byte, ${mime}). Mostrala con ![${prompt.slice(0, 40)}](${path})${mime === expected ? "" : `\nAttenzione: il servizio ha restituito ${mime} e non ${expected}.`}`;
}
