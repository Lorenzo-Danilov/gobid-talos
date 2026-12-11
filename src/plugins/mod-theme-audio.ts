import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, isAbsolute } from "node:path";
import type { ExtensionContext } from "../extensions/types.js";
import { validateModThemeColors } from "../tui/mod-theme.js";
import { onPath } from "./mod-session-extra.js";

type Data = Record<string, unknown>;
type Run = (argv: readonly string[], signal?: AbortSignal) => Promise<{ exitCode: number; stderr: string }>;
const TERMINAL_ONLY = "il terminale disegna solo colors";
const MIME_EXTENSIONS: Readonly<Record<string, string>> = { "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/mpeg": ".mp3", "audio/ogg": ".ogg", "audio/flac": ".flac", "audio/aac": ".aac" };

export function audioPlayer(file: string, gain: number | undefined, env: NodeJS.ProcessEnv, platform = process.platform): readonly string[] | null {
  if (platform === "darwin") return ["afplay", ...(gain !== undefined ? ["-v", String(gain)] : []), file];
  if (platform === "win32") return ["powershell", "-NoProfile", "-Command", "(New-Object Media.SoundPlayer $args[0]).PlaySync()", file];
  if (onPath("paplay", env)) return ["paplay", ...(gain !== undefined ? ["--volume=" + Math.round(Math.min(1, Math.max(0, gain)) * 65536)] : []), file];
  if (onPath("ffplay", env)) return ["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet", ...(gain !== undefined ? ["-volume", String(Math.round(gain * 100))] : []), file];
  if (onPath("aplay", env)) return ["aplay", "-q", file];
  return null;
}

export function speechCommand(text: string, voice: string | undefined, env: NodeJS.ProcessEnv, platform = process.platform): readonly string[] | null {
  if (platform === "darwin") return ["say", ...(voice ? ["-v", voice] : []), text];
  if (platform === "win32") return ["powershell", "-NoProfile", "-Command", "Add-Type -AssemblyName System.Speech;$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;if($args[1]){$s.SelectVoice($args[1])};$s.Speak($args[0])", text, voice ?? ""];
  if (onPath("spd-say", env)) return ["spd-say", "-w", ...(voice ? ["-y", voice] : []), text];
  if (onPath("espeak-ng", env)) return ["espeak-ng", ...(voice ? ["-v", voice] : []), text];
  if (onPath("espeak", env)) return ["espeak", ...(voice ? ["-v", voice] : []), text];
  return null;
}

export function createModThemeAudio(options: { ctx: ExtensionContext; pluginRoot: string; env: () => NodeJS.ProcessEnv; run: Run; lifetime: AbortSignal }) {
  let speaking: Promise<unknown> = Promise.resolve();
  const theme = {
    set: async (attributes: Data = {}) => {
      const requestId = randomUUID();
      if (!attributes || typeof attributes !== "object" || Object.keys(attributes).some(key => !["backdrop", "overrideColorScheme", "colors", "sound", "style"].includes(key))) throw new Error("Attributi theme.set non validi");
      if (attributes.overrideColorScheme !== undefined && attributes.overrideColorScheme !== "light" && attributes.overrideColorScheme !== "dark") throw new Error("overrideColorScheme non valido");
      if (attributes.backdrop && typeof attributes.backdrop === "object" && "image" in attributes.backdrop) throw new Error("backdrop { image } rifiutato: ridisegna l'immagine come SVG");
      const host = options.ctx.modTheme;
      if (!host) return { isDrawn: false, requestId, reason: "tema non disponibile in questo client" };
      if (attributes.colors === undefined) { host.clear(); return { isDrawn: false, requestId, reason: TERMINAL_ONLY }; }
      validateModThemeColors(attributes.colors);
      const outcome = host.set(attributes.colors, attributes.overrideColorScheme as "light" | "dark" | undefined);
      return "reason" in outcome ? { isDrawn: false, requestId, reason: outcome.reason } : { isDrawn: true, requestId };
    },
    clear: async () => {
      const requestId = randomUUID();
      if (!options.ctx.modTheme) return { isDrawn: false, requestId, reason: "tema non disponibile in questo client" };
      options.ctx.modTheme.clear();
      return { isDrawn: true, requestId };
    },
  };
  const assetPath = (asset: string) => {
    const path = resolve(options.pluginRoot, asset), rel = relative(options.pluginRoot, path);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("L'asset audio deve stare nella cartella del plugin");
    return path;
  };
  const audio = {
    play: async (clip: Data, settings: Data = {}) => {
      if (!clip || typeof clip !== "object") throw new Error("Clip audio non valida");
      if (settings.gain !== undefined && (typeof settings.gain !== "number" || settings.gain < 0 || settings.gain > 4)) throw new Error("gain non valido");
      if (settings.shouldLoop === true && !(settings.signal instanceof AbortSignal)) throw new Error("Un loop richiede signal");
      let file: string, cleanup = () => {};
      if (typeof clip.asset === "string") file = assetPath(clip.asset);
      else if (typeof clip.base64 === "string" && typeof clip.mime === "string") {
        const extension = MIME_EXTENSIONS[clip.mime]; if (!extension) throw new Error("MIME audio non supportato: " + clip.mime);
        const bytes = Buffer.from(clip.base64, "base64"); if (bytes.length > 8 * 1024 * 1024) throw new Error("Clip audio troppo grande");
        const dir = mkdtempSync(join(tmpdir(), "talos-audio-")); file = join(dir, "clip" + extension); writeFileSync(file, bytes);
        cleanup = () => rmSync(dir, { recursive: true, force: true });
      } else if (typeof clip.url === "string") throw new Error("Clip audio da URL non supportata in Talos: usa asset o base64");
      else throw new Error("Clip audio non valida");
      try {
        const argv = audioPlayer(file, settings.gain as number | undefined, options.env());
        if (!argv) return;
        const signal = AbortSignal.any([options.lifetime, ...(settings.signal instanceof AbortSignal ? [settings.signal] : [])]);
        do {
          if (signal.aborted) return;
          const result = await options.run(argv, signal).catch(error => { if (signal.aborted) return { exitCode: 0, stderr: "" }; throw error; });
          if (result.exitCode !== 0 && !signal.aborted) throw new Error("Riproduzione non riuscita: " + result.stderr.slice(0, 300));
        } while (settings.shouldLoop === true && !signal.aborted);
      } finally { cleanup(); }
    },
    speak: async (text: string, settings: Data = {}) => {
      if (typeof text !== "string" || !text.trim() || text.length > 20000) throw new Error("Testo da pronunciare non valido");
      if (settings.voice !== undefined && (typeof settings.voice !== "string" || !/^[\w .()-]{1,64}$/.test(settings.voice))) throw new Error("Voce non valida");
      const argv = speechCommand(text, settings.voice as string | undefined, options.env());
      if (!argv) throw new Error("Nessun sintetizzatore vocale di sistema disponibile");
      const signal = AbortSignal.any([options.lifetime, ...(settings.signal instanceof AbortSignal ? [settings.signal] : [])]);
      signal.throwIfAborted();
      const turn = speaking.catch(() => {}).then(async () => {
        signal.throwIfAborted();
        const result = await options.run(argv, signal);
        if (result.exitCode !== 0) throw new Error("Sintesi vocale non riuscita: " + result.stderr.slice(0, 300));
        return { via: "system" as const };
      });
      speaking = turn;
      return turn;
    },
  };
  return { theme, audio };
}
