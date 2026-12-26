import type { Harness } from "../core/bootstrap.js";
import { DEFAULT_USER_GUIDE } from "../core/user-guide.js";
import { DiveSession, type DiveSessionDeps, type DiveStatus } from "../voice/dive-session.js";
import { claimMicrophone, releaseMicrophone, type MicrophoneOwner } from "../voice/microphone-lease.js";
import { notifyStatus } from "./command-feedback.js";
import type { InputControl } from "./repl.js";
import { getLanguage, tr } from "./i18n.js";

export const DICTATION_KEY = "Alt+D";
const ANSWER_MS = 20_000;
type Voice = Pick<DiveSessionDeps, "spec" | "microphone" | "transcriber" | "retryMs" | "maxTalkMs">;

export function microphoneLease(owner: MicrophoneOwner): NonNullable<DiveSessionDeps["lease"]> {
  return {
    claim: () => claimMicrophone(owner) ? undefined : owner === "dictation"
      ? tr("Gobid Dive sta usando il microfono: fermalo con /dive stop", "Gobid Dive is using the microphone: stop it with /dive stop")
      : tr("la dettatura sta usando il microfono", "dictation is using the microphone"),
    release: () => releaseMicrophone(owner),
  };
}

export function dictatedText(raw: string, box: { readonly text: string; readonly cursor: number }): string {
  const text = raw.replace(/[\x00-\x1f\x7f-\x9f]+/g, " ").replace(/ {2,}/g, " ").trim();
  if (!text) return "";
  const before = box.text[box.cursor - 1], after = box.text[box.cursor];
  return (before && !/\s/.test(before) ? " " : "") + text + (after && !/\s/.test(after) ? " " : "");
}

export class Dictation {
  private readonly session: DiveSession;
  private waiting?: NodeJS.Timeout;
  private heard = false;
  private closing = false;

  constructor(private readonly harness: Pick<Harness, "config" | "env">, private readonly ctl: InputControl, voice: Voice = {}, private readonly answerMs = ANSWER_MS) {
    this.session = new DiveSession({ ...voice,
      guide: () => ({ ...(harness.config.userGuide ?? DEFAULT_USER_GUIDE), pushToTalk: true }), env: () => harness.env, language: () => getLanguage(),
      lease: microphoneLease("dictation"), submit: text => this.insert(text), status: status => this.status(status) });
  }

  get active(): boolean { return this.session.state !== "idle"; }

  async toggle(): Promise<void> {
    if (!this.ctl.fillPromptBox || !this.ctl.readPromptBox) { notifyStatus(this.ctl, tr("La dettatura funziona solo nella schermata completa.", "Dictation works only in the full screen."), true); return; }
    if (((this.ctl as { readonly viewedSession?: string }).viewedSession ?? "main") !== "main") { notifyStatus(this.ctl, tr("La dettatura scrive nella chat principale: torna lì e riprova.", "Dictation writes in the main chat: go back there and try again."), true); return; }
    if (this.active && !this.session.talking) { this.close(tr("Dettatura annullata.", "Dictation cancelled.")); return; }
    if (!this.active) {
      this.heard = false; this.closing = false;
      this.ctl.setRoomStatus?.(tr("Apro il microfono per la dettatura", "Opening the microphone for dictation"), "running");
    }
    await this.session.talk();
  }

  stop(): void {
    if (this.waiting) clearTimeout(this.waiting);
    this.waiting = undefined;
    this.closing = true;
    this.session.stop();
    this.ctl.setVoiceCapture?.(false, DICTATION_KEY);
  }

  private close(message: string, failed = false): void { this.stop(); notifyStatus(this.ctl, message, failed); }

  private insert(raw: string): boolean {
    const text = dictatedText(raw, this.ctl.readPromptBox!());
    try { return !text || (this.ctl.fillPromptBox!(text, "insert") as { readonly isFilled: boolean }).isFilled; }
    catch { return true; }
  }

  private status(status: DiveStatus): void {
    if (this.closing) return;
    if (status.kind === "talking") {
      this.heard = true;
      this.ctl.setVoiceCapture?.(true, DICTATION_KEY, true);
      this.ctl.setRoomStatus?.(tr("Dettatura in corso · {key} per inserire il testo", "Dictating · {key} to insert the text", { key: DICTATION_KEY }), "running");
    } else if (status.kind === "partial") {
      if (!this.session.talking && !this.waiting) {
        this.ctl.setVoiceCapture?.(false, DICTATION_KEY);
        this.waiting = setTimeout(() => this.close(tr("Nessun testo ricevuto dalla trascrizione.", "No text received from the transcription."), true), this.answerMs);
        this.waiting.unref?.();
      }
      if (status.text) this.ctl.setRoomStatus?.(tr("Dettatura: {text}", "Dictation: {text}", { text: status.text }), "running");
    } else if (status.kind === "sent") this.close(tr("Testo dettato inserito nel messaggio: rileggilo e premi Invio.", "Dictated text added to the message: read it and press Enter."));
    else if (status.kind === "listening") { if (this.heard) this.close(tr("Non ho sentito parole.", "No words heard.")); }
    else if (status.kind === "error") this.close(tr("Dettatura non riuscita: {message}", "Dictation failed: {message}", { message: status.message }), true);
  }
}

let current: { readonly dictation: Dictation; readonly harness: Harness; readonly ctl: InputControl } | undefined;

export function stopDictation(): void { current?.dictation.stop(); }

export async function toggleDictation(harness: Harness, ctl: InputControl): Promise<void> {
  if (current && (current.harness !== harness || current.ctl !== ctl)) { current.dictation.stop(); current = undefined; }
  if (!current) {
    process.removeListener("exit", stopDictation);
    process.once("exit", stopDictation);
    current = { dictation: new Dictation(harness, ctl), harness, ctl };
  }
  await current.dictation.toggle();
}
