import * as readline from "node:readline";
import { stdin, stdout } from "node:process";
import type { LinearDialog } from "./linear-select.js";
import type { InputControl } from "./repl.js";
import { screenReaderWanted } from "./screen-reader-env.js";
import { plainText } from "./terminal-text.js";
import { tr } from "./i18n.js";

const LINK = /\x1b\]8;[^;]*;([^\x1b\x07]*)(?:\x1b\\|\x07)([\s\S]*?)\x1b\]8;;(?:\x1b\\|\x07)/g;
const VERTICAL = /[ \t]*[\u{2502}\u{2503}\u{2551}][ \t]*/gu;
const DECORATION = /[\u{2190}-\u{21ff}\u{2300}-\u{23ff}\u{2500}-\u{27bf}\u{2800}-\u{28ff}\u{29eb}\u{2b00}-\u{2bff}]/gu;

function linkText(_match: string, href: string, label: string): string {
  const text = plainText(label).trim();
  if (href.startsWith("talos-") && text.startsWith("[")) return "";
  return /^(?:https?|mailto):/.test(href) && !text.includes(href) ? `${text} (${href})` : text;
}

export function linearText(text: string): string {
  return plainText(text.replace(LINK, linkText)).replace(VERTICAL, " | ").replace(DECORATION, "")
    .split("\n").map(line => line.replace(/[ \t]{2,}/g, " ").replace(/^(?: \| )+|(?: \| )+$/g, "").replace(/^\s*\u{203a} /u, "")).join("\n");
}

export class LinearWriter {
  private lineStart = true;
  private blank = true;
  constructor(private readonly out: (text: string) => void) {}
  write(text: string): void {
    let result = "";
    linearText(text).split("\n").forEach((piece, index, all) => {
      const part = index < all.length - 1 ? piece.trimEnd() : piece;
      if (index) { if (!this.lineStart || !this.blank) result += "\n"; this.blank = this.lineStart; this.lineStart = true; }
      const line = this.lineStart ? part.trimStart() : part;
      if (!line) return;
      result += line; this.lineStart = false; this.blank = false;
    });
    if (result) this.out(result);
  }
  line(text: string): void { this.write((this.lineStart ? "" : "\n") + text + "\n"); }
}

export function screenReaderControl(base: InputControl, rl: readline.Interface, out: (text: string) => void): InputControl & { readonly linear: LinearDialog } {
  const writer = new LinearWriter(out);
  let working = false;
  const ask: LinearDialog["ask"] = (label, signal) => new Promise(resolve => {
    if (signal?.aborted) { resolve(null); return; }
    const draft = rl.line;
    if (draft) { rl.write(null, { ctrl: true, name: "e" }); rl.write(null, { ctrl: true, name: "u" }); }
    const finish = (answer: string | null): void => {
      signal?.removeEventListener("abort", abort);
      resolve(answer);
      if (draft) rl.write(draft);
    };
    const abort = (): void => finish(null);
    signal?.addEventListener("abort", abort, { once: true });
    rl.question(`${linearText(label).trim()} `, { signal }, finish);
  });
  const linear: LinearDialog = { say: text => writer.line(text), ask };
  return {
    ...base, linear,
    write: text => writer.write(text),
    clearConversation: () => writer.line(tr("Conversazione svuotata.", "Conversation cleared.")),
    setRoomStatus: label => { if (label) writer.line(label); },
    setStatus: label => {
      if (label && !working) writer.line(tr("Talos sta lavorando.", "Talos is working."));
      working = Boolean(label);
    },
    promptInput: async (label, options) => {
      if (options?.secret) { writer.line(tr("Questo valore è riservato e qui non si può scrivere: usa una variabile d'ambiente o la schermata completa.", "This value is private and cannot be typed here: use an environment variable or the full screen.")); return null; }
      return (await ask(label, options?.signal)) || null;
    },
  };
}

export function startupLinear(env: NodeJS.ProcessEnv): LinearDialog | undefined {
  if (!screenReaderWanted(env)) return undefined;
  const writer = new LinearWriter(text => { stdout.write(text); });
  return {
    say: text => writer.line(text),
    ask: label => new Promise(resolve => {
      const rl = readline.createInterface({ input: stdin, output: stdout });
      let answer: string | null = null;
      rl.once("close", () => resolve(answer));
      rl.question(`${linearText(label).trim()} `, text => { answer = text; rl.close(); });
    }),
  };
}

export function screenReaderWelcome(model: string, cwd: string): string {
  return [tr("GobidGroup Talos, modalità per lettori di schermo.", "GobidGroup Talos, screen reader mode."), tr("Modello: {model}", "Model: {model}", { model }),
    tr("Cartella: {cwd}", "Folder: {cwd}", { cwd }), tr("Scrivi un messaggio e premi Invio. /help elenca i comandi, /quit chiude.", "Write a message and press Enter. /help lists the commands, /quit closes."), ""].join("\n");
}
