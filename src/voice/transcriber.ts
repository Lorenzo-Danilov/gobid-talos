import { McpWebSocket } from "../mcp/websocket.js";
import type { SpeechConfig } from "../core/user-guide.js";

export interface TranscriptHandlers {
  readonly partial: (text: string) => void;
  readonly final: (text: string) => void;
  readonly error: (message: string) => void;
}

export interface Transcriber {
  readonly rate: number;
  push(pcm: Buffer): void;
  begin?(): void;
  end?(): void;
  close(): void;
}

export interface RealtimeSocket {
  connect(url: string, headers: Readonly<Record<string, string>>, signal: AbortSignal): Promise<void>;
  send(text: string): void;
  close(): void;
}

export interface TranscriberDeps {
  readonly fetchImpl?: typeof fetch;
  readonly socket?: (receive: (text: string) => void, disconnected: () => void) => RealtimeSocket;
}

export const REALTIME_RATE = 24_000;
export const CHUNKED_RATE = 16_000;

export const DEDICATED_SPEECH_KEY_ID = "dive-transcription";
export const DEDICATED_SPEECH_KEY_ENV = "TALOS_DIVE_TRANSCRIPTION_API_KEY";
export const DEDICATED_SPEECH_URL_ENV = "TALOS_DIVE_TRANSCRIPTION_BASE_URL";

function sameEndpoint(left: string, right: string): boolean {
  return left.trim().replace(/\/+$/, "").toLowerCase() === right.trim().replace(/\/+$/, "").toLowerCase();
}

export function dedicatedSpeechKey(speech: SpeechConfig, env: NodeJS.ProcessEnv): string | undefined {
  const key = env[DEDICATED_SPEECH_KEY_ENV]?.trim();
  if (!key) return undefined;
  const endpoint = env[DEDICATED_SPEECH_URL_ENV]?.trim();
  return !endpoint || sameEndpoint(endpoint, speech.baseUrl) ? key : undefined;
}

export function speechApiKey(speech: SpeechConfig, env: NodeJS.ProcessEnv): string | undefined {
  const dedicated = dedicatedSpeechKey(speech, env);
  if (dedicated) return dedicated;
  if (!speech.apiKeyEnv) return undefined;
  const value = env[speech.apiKeyEnv]?.trim();
  return value || undefined;
}

export function realtimeUrl(baseUrl: string): string {
  return `${baseUrl.replace(/^http/, "ws")}/realtime?intent=transcription`;
}

const LATIN_LANGUAGES = new Set(["it", "en", "es", "de", "fr", "pt", "nl", "ca", "ro", "pl", "sv", "da", "no", "fi", "cs", "hr", "sl", "sk", "hu", "tr", "id", "ms", "vi"]);
const FOREIGN_SCRIPTS = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]+/gu;
const PHANTOM_PHRASES = /^(?:grazie(?: (?:a tutti|per (?:la visione|l'attenzione)))?|thank you(?: (?:for watching|very much))?|thanks(?: for watching)?|sottotitoli .*|subtitles .*|amara\.org.*|you|bye|ciao ciao)[.!?\s]*$/iu;

export function cleanTranscript(text: string, language: string | undefined): string {
  const latin = !!language && LATIN_LANGUAGES.has(language);
  const foreign = latin && FOREIGN_SCRIPTS.test(text);
  FOREIGN_SCRIPTS.lastIndex = 0;
  const kept = (foreign ? text.replace(FOREIGN_SCRIPTS, " ") : text).replace(/\s+/g, " ").replace(/\s+([,.!?;:])/g, "$1").trim();
  if (!/\p{L}/u.test(kept)) return "";
  if (foreign && kept.split(" ").filter(word => /\p{L}{2,}/u.test(word)).length < 2) return "";
  return PHANTOM_PHRASES.test(kept) ? "" : kept;
}

export interface TranscriberMode {
  readonly manual?: boolean;
}

const MIN_TALK_MS = 250;

function minTalkBytes(rate: number): number {
  return Math.round(rate * MIN_TALK_MS / 1000) * 2;
}

const LANGUAGES_FIELD = /^gpt-live-transcribe/;

export function realtimeSessionUpdate(speech: SpeechConfig): Record<string, unknown> {
  const language = speech.language ? LANGUAGES_FIELD.test(speech.model) ? { languages: [speech.language] } : { language: speech.language } : {};
  return {
    type: "session.update",
    session: {
      type: "transcription",
      audio: {
        input: {
          format: { type: "audio/pcm", rate: REALTIME_RATE },
          transcription: { model: speech.model, ...language },
          turn_detection: null,
        },
      },
    },
  };
}

export function realtimeEvents(handlers: TranscriptHandlers): (text: string) => void {
  const drafts = new Map<string, string>();
  return text => {
    let event: Record<string, unknown>;
    try { event = JSON.parse(text) as Record<string, unknown>; } catch { return; }
    const item = typeof event["item_id"] === "string" ? event["item_id"] : "";
    switch (event["type"]) {
      case "conversation.item.input_audio_transcription.delta": {
        const next = (drafts.get(item) ?? "") + (typeof event["delta"] === "string" ? event["delta"] : "");
        drafts.set(item, next);
        handlers.partial(next);
        return;
      }
      case "conversation.item.input_audio_transcription.completed": {
        const transcript = (typeof event["transcript"] === "string" ? event["transcript"] : drafts.get(item) ?? "").trim();
        drafts.delete(item);
        if (transcript) handlers.final(transcript);
        return;
      }
      case "conversation.item.input_audio_transcription.failed":
      case "error": {
        const error = event["error"] as Record<string, unknown> | undefined;
        handlers.error(typeof error?.["message"] === "string" ? error["message"] : "errore della trascrizione");
        return;
      }
    }
  };
}

export async function openRealtimeTranscriber(speech: SpeechConfig, apiKey: string | undefined, handlers: TranscriptHandlers,
  signal: AbortSignal, deps: TranscriberDeps = {}, mode: TranscriberMode = {}): Promise<Transcriber> {
  let open = true, speaking = false;
  const receive = realtimeEvents(handlers);
  const socket = (deps.socket ?? ((onText, onClose) => new McpWebSocket(onText, onClose)))(receive, () => {
    if (open) { open = false; handlers.error("connessione Realtime chiusa"); }
  });
  await socket.connect(realtimeUrl(speech.baseUrl), apiKey ? { Authorization: `Bearer ${apiKey}` } : {}, signal);
  const send = (event: Record<string, unknown>): void => {
    if (!open) return;
    try { socket.send(JSON.stringify(event)); }
    catch (error) { open = false; handlers.error(error instanceof Error ? error.message : String(error)); }
  };
  send(realtimeSessionUpdate(speech));
  const segmenter = new SpeechSegmenter({ rate: REALTIME_RATE, silenceMs: 600, listener: {
    frame: pcm => send({ type: "input_audio_buffer.append", audio: pcm.toString("base64") }),
    end: kept => send({ type: kept ? "input_audio_buffer.commit" : "input_audio_buffer.clear" }),
  } });
  if (mode.manual) {
    let talking = false, bytes = 0;
    return {
      rate: REALTIME_RATE,
      push: pcm => {
        if (!open || !talking || !pcm.length) return;
        bytes += pcm.length;
        send({ type: "input_audio_buffer.append", audio: pcm.toString("base64") });
      },
      begin: () => { if (!open || talking) return; talking = true; bytes = 0; handlers.partial("…"); },
      end: () => {
        if (!talking) return;
        talking = false;
        send({ type: bytes >= minTalkBytes(REALTIME_RATE) ? "input_audio_buffer.commit" : "input_audio_buffer.clear" });
        if (bytes < minTalkBytes(REALTIME_RATE)) handlers.partial("");
      },
      close: () => { open = false; socket.close(); },
    };
  }
  return {
    rate: REALTIME_RATE,
    push: pcm => {
      if (!open || !pcm.length) return;
      segmenter.push(pcm);
      if (segmenter.speaking !== speaking) { speaking = segmenter.speaking; if (speaking) handlers.partial("…"); }
    },
    close: () => { open = false; socket.close(); },
  };
}

export interface SegmenterOptions {
  readonly rate: number;
  readonly silenceMs?: number;
  readonly minSpeechMs?: number;
  readonly maxSegmentMs?: number;
  readonly floor?: number;
  readonly listener?: SegmentListener;
}

export interface SegmentListener {
  readonly frame: (pcm: Buffer) => void;
  readonly end: (kept: boolean) => void;
}

export class SpeechSegmenter {
  private readonly frameBytes: number;
  private readonly silenceFrames: number;
  private readonly minSpeechFrames: number;
  private readonly maxFrames: number;
  private readonly prerollFrames = 15;
  private readonly floor: number;
  private pending = Buffer.alloc(0);
  private preroll: Buffer[] = [];
  private segment: Buffer[] = [];
  private speechFrames = 0;
  private quietFrames = 0;
  private noise = 0;
  private readonly listener?: SegmentListener;
  constructor(options: SegmenterOptions) {
    this.listener = options.listener;
    const frameMs = 20;
    this.frameBytes = Math.round(options.rate * frameMs / 1000) * 2;
    this.silenceFrames = Math.round((options.silenceMs ?? 700) / frameMs);
    this.minSpeechFrames = Math.round((options.minSpeechMs ?? 250) / frameMs);
    this.maxFrames = Math.round((options.maxSegmentMs ?? 20_000) / frameMs);
    this.floor = options.floor ?? 600;
  }
  get speaking(): boolean { return this.segment.length > 0; }
  push(pcm: Buffer): Buffer[] {
    this.pending = Buffer.concat([this.pending, pcm]);
    const out: Buffer[] = [];
    while (this.pending.length >= this.frameBytes) {
      const frame = this.pending.subarray(0, this.frameBytes);
      this.pending = this.pending.subarray(this.frameBytes);
      const done = this.frame(Buffer.from(frame));
      if (done) out.push(done);
    }
    return out;
  }
  flush(): Buffer | undefined {
    return this.finish();
  }
  private frame(frame: Buffer): Buffer | undefined {
    let sum = 0;
    for (let index = 0; index + 1 < frame.length; index += 2) { const sample = frame.readInt16LE(index); sum += sample * sample; }
    const rms = Math.sqrt(sum / (frame.length / 2));
    const voiced = rms > Math.max(this.floor, this.noise * 3);
    if (!this.segment.length) {
      if (!voiced) {
        this.noise = this.noise ? this.noise * 0.95 + rms * 0.05 : rms;
        this.preroll = [...this.preroll, frame].slice(-this.prerollFrames);
        return undefined;
      }
      this.segment = [...this.preroll];
      this.preroll = [];
      for (const early of this.segment) this.listener?.frame(early);
    }
    this.segment.push(frame);
    this.listener?.frame(frame);
    if (voiced) { this.speechFrames += 1; this.quietFrames = 0; } else this.quietFrames += 1;
    if (this.quietFrames >= this.silenceFrames || this.segment.length >= this.maxFrames) return this.finish();
    return undefined;
  }
  private finish(): Buffer | undefined {
    const enough = this.speechFrames >= this.minSpeechFrames;
    const audio = Buffer.concat(this.segment);
    if (this.segment.length) this.listener?.end(enough && audio.length > 0);
    this.segment = []; this.speechFrames = 0; this.quietFrames = 0;
    return enough && audio.length ? audio : undefined;
  }
}

export function wavFile(pcm: Buffer, rate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVE", 8);
  header.write("fmt ", 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export async function transcribeSegment(speech: SpeechConfig, apiKey: string | undefined, pcm: Buffer, rate: number,
  signal: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(wavFile(pcm, rate))], { type: "audio/wav" }), "speech.wav");
  form.append("model", speech.model);
  form.append("response_format", "json");
  if (speech.language) form.append("language", speech.language);
  const response = await fetchImpl(`${speech.baseUrl}/audio/transcriptions`, { method: "POST", body: form, signal,
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {} });
  if (!response.ok) throw new Error(`trascrizione HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
  const body = await response.json() as Record<string, unknown>;
  return typeof body["text"] === "string" ? body["text"].trim() : "";
}

export function openChunkedTranscriber(speech: SpeechConfig, apiKey: string | undefined, handlers: TranscriptHandlers,
  signal: AbortSignal, deps: TranscriberDeps = {}, mode: TranscriberMode = {}): Transcriber {
  const segmenter = new SpeechSegmenter({ rate: CHUNKED_RATE });
  let open = true, chain: Promise<void> = Promise.resolve(), speaking = false;
  const send = (pcm: Buffer): void => {
    chain = chain.then(async () => {
      if (!open) return;
      try {
        const text = await transcribeSegment(speech, apiKey, pcm, CHUNKED_RATE, signal, deps.fetchImpl);
        if (open && text) handlers.final(text);
      } catch (error) {
        if (open && !signal.aborted) handlers.error(error instanceof Error ? error.message : String(error));
      }
    });
  };
  if (mode.manual) {
    let talking = false, heard: Buffer[] = [];
    return {
      rate: CHUNKED_RATE,
      push: pcm => { if (open && talking && pcm.length) heard = [...heard, pcm]; },
      begin: () => { if (!open || talking) return; talking = true; heard = []; handlers.partial("…"); },
      end: () => {
        if (!talking) return;
        talking = false;
        const audio = Buffer.concat(heard);
        heard = [];
        if (audio.length >= minTalkBytes(CHUNKED_RATE)) send(audio); else handlers.partial("");
      },
      close: () => { open = false; },
    };
  }
  return {
    rate: CHUNKED_RATE,
    push: pcm => {
      if (!open) return;
      for (const segment of segmenter.push(pcm)) send(segment);
      if (segmenter.speaking !== speaking) { speaking = segmenter.speaking; handlers.partial(speaking ? "…" : ""); }
    },
    close: () => { open = false; },
  };
}

export async function openTranscriber(speech: SpeechConfig, env: NodeJS.ProcessEnv, handlers: TranscriptHandlers,
  signal: AbortSignal, deps: TranscriberDeps = {}, mode: TranscriberMode = {}): Promise<Transcriber> {
  const apiKey = speechApiKey(speech, env);
  if (speech.apiKeyEnv && !apiKey) throw new Error(`manca la chiave ${speech.apiKeyEnv}: impostane una solo per la trascrizione in /dive, collegala con /login o impostala nell'ambiente`);
  return speech.provider === "openai-realtime"
    ? openRealtimeTranscriber(speech, apiKey, handlers, signal, deps, mode)
    : openChunkedTranscriber(speech, apiKey, handlers, signal, deps, mode);
}
