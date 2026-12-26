import { errorText } from "../core/values.js";
import type { SpeechConfig, UserGuideConfig } from "../core/user-guide.js";
import { microphoneSpec, openMicrophone, type Microphone } from "./microphone.js";
import { cleanTranscript, openTranscriber, type Transcriber } from "./transcriber.js";

export type DiveState = "idle" | "starting" | "listening";

export type DiveStatus =
  | { readonly kind: "listening"; readonly device: string; readonly pushToTalk?: boolean }
  | { readonly kind: "talking" }
  | { readonly kind: "partial"; readonly text: string }
  | { readonly kind: "sent"; readonly text: string }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "stopped" };

export interface DiveSessionDeps {
  readonly guide: () => UserGuideConfig;
  readonly env: () => NodeJS.ProcessEnv;
  readonly submit: (text: string) => boolean;
  readonly status: (status: DiveStatus) => void;
  readonly language?: () => string | undefined;
  readonly spec?: typeof microphoneSpec;
  readonly microphone?: typeof openMicrophone;
  readonly transcriber?: typeof openTranscriber;
  readonly retryMs?: number;
  readonly maxTalkMs?: number;
  readonly lease?: { claim(): string | undefined; release(): void };
}

const PREROLL_MS = 300;

export class DiveSession {
  private current: DiveState = "idle";
  private controller?: AbortController;
  private mic?: Microphone;
  private stt?: Transcriber;
  private pending: string[] = [];
  private timer?: NodeJS.Timeout;
  private label = "";
  private manual = false;
  private speaking = false;
  private language: string | undefined;
  private preroll: Buffer[] = [];
  private prerollBytes = 0;
  private talkLimit?: NodeJS.Timeout;
  constructor(private readonly deps: DiveSessionDeps) {}

  get state(): DiveState { return this.current; }
  get device(): string { return this.label; }
  get queued(): number { return this.pending.length; }
  get pushToTalk(): boolean { return this.manual; }
  get talking(): boolean { return this.speaking; }

  async start(): Promise<string | undefined> {
    if (this.current !== "idle") return undefined;
    const taken = this.deps.lease?.claim();
    if (taken) { this.deps.status({ kind: "error", message: taken }); return taken; }
    this.current = "starting";
    const controller = new AbortController();
    this.controller = controller;
    const guide = this.deps.guide(), env = this.deps.env();
    const speech = this.speechOf(guide.speech);
    this.language = speech.language;
    this.manual = guide.pushToTalk === true;
    try {
      const stt = await (this.deps.transcriber ?? openTranscriber)(speech, env, {
        partial: text => { if (this.controller === controller) this.deps.status({ kind: "partial", text }); },
        final: text => { if (this.controller === controller) this.deliver(text); },
        error: message => { if (this.controller === controller) this.fail(message); },
      }, controller.signal, {}, { manual: this.manual });
      if (controller.signal.aborted) { stt.close(); return undefined; }
      this.stt = stt;
      if (this.manual && (!stt.begin || !stt.end)) return this.fail("il servizio di trascrizione non supporta il push to talk");
      this.prerollBytes = Math.round(stt.rate * PREROLL_MS / 1000) * 2;
      const spec = (this.deps.spec ?? microphoneSpec)({ rate: stt.rate, env, ...(guide.microphone ? { custom: guide.microphone } : {}) });
      if ("error" in spec) return this.fail(spec.error);
      this.mic = (this.deps.microphone ?? openMicrophone)(spec, {
        audio: chunk => this.audio(chunk),
        end: error => { if (this.controller === controller && error) this.fail(error); },
      }, env);
      this.label = spec.label;
      this.current = "listening";
      this.deps.status({ kind: "listening", device: spec.label, ...(this.manual ? { pushToTalk: true } : {}) });
      return undefined;
    } catch (error) {
      return this.controller === controller ? this.fail(errorText(error)) : undefined;
    }
  }

  async talk(): Promise<string | undefined> {
    if (this.current === "idle") {
      const error = await this.start();
      if (error) return error;
    }
    if (this.current !== "listening" || !this.manual || !this.stt?.begin || !this.stt.end) return undefined;
    if (this.speaking) { this.endTalk(); return undefined; }
    this.speaking = true;
    this.stt.begin();
    for (const chunk of this.preroll) this.stt.push(chunk);
    this.preroll = [];
    this.deps.status({ kind: "talking" });
    this.talkLimit = setTimeout(() => this.endTalk(), this.deps.maxTalkMs ?? 60_000);
    return undefined;
  }

  stop(): void {
    if (this.current === "idle") return;
    this.release();
    this.deps.status({ kind: "stopped" });
  }

  private speechOf(speech: SpeechConfig): SpeechConfig {
    if (speech.language) return speech;
    const language = this.deps.language?.();
    return language ? { ...speech, language } : speech;
  }

  private audio(chunk: Buffer): void {
    if (!this.manual || this.speaking) { this.stt?.push(chunk); return; }
    const kept = [...this.preroll, chunk];
    let bytes = kept.reduce((sum, item) => sum + item.length, 0);
    while (kept.length > 1 && bytes - kept[0]!.length >= this.prerollBytes) bytes -= kept.shift()!.length;
    this.preroll = kept;
  }

  private endTalk(): void {
    if (!this.speaking) return;
    this.speaking = false;
    if (this.talkLimit) clearTimeout(this.talkLimit);
    this.talkLimit = undefined;
    this.stt?.end?.();
    if (this.current === "listening") this.deps.status({ kind: "partial", text: "…" });
  }

  private release(): void {
    this.controller?.abort();
    this.controller = undefined;
    this.mic?.stop(); this.mic = undefined;
    this.deps.lease?.release();
    this.stt?.close(); this.stt = undefined;
    if (this.timer) clearTimeout(this.timer);
    if (this.talkLimit) clearTimeout(this.talkLimit);
    this.timer = undefined;
    this.talkLimit = undefined;
    this.speaking = false;
    this.preroll = [];
    this.current = "idle";
  }

  private fail(message: string): string {
    this.release();
    this.deps.status({ kind: "error", message });
    return message;
  }

  private deliver(raw: string): void {
    const text = cleanTranscript(raw, this.language);
    if (!text) {
      if (this.current === "listening") this.deps.status(this.manual ? { kind: "listening", device: this.label, pushToTalk: true } : { kind: "partial", text: "" });
      return;
    }
    this.pending = [...this.pending, text];
    this.flush();
  }

  private flush(): void {
    this.timer = undefined;
    while (this.pending.length) {
      const [next, ...rest] = this.pending;
      if (!this.deps.submit(next!)) break;
      this.pending = rest;
      this.deps.status({ kind: "sent", text: next! });
    }
    if (this.pending.length && !this.timer && this.current !== "idle") this.timer = setTimeout(() => this.flush(), this.deps.retryMs ?? 700);
  }
}
