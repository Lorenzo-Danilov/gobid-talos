import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import type { PromptQueue } from "../src/tui/prompt-queue.js";
import { clipboardCommands, copyText, lastAssistantText, runClipboardCommand } from "../src/tui/clipboard-text.js";
import { QUICK_HELP } from "../src/tui/quick-help.js";
import { builtinNames } from "../src/tui/commands.js";
import { renderMarkdown } from "../src/tui/markdown.js";
import { terminalWidth } from "../src/tui/terminal-text.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { buildTerminalHeader, buildTerminalWelcome } from "../src/tui/status-line.js";
const plain = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

interface Probe {
  active: boolean;
  buffer: string;
  running: boolean;
  queue: PromptQueue;
  runAbort: AbortController;
  ctrlCConfirmation: { action: string; until: number } | null;
  feed(text: string): void;
  onCtrlC(): void;
  cancelCtrlC(): void;
  render(): void;
  quit(): void;
  promptInput(label: string): Promise<string | null>;
  layout(): { lines: string[] };
}
function probe() {
  const p = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null,
    hint: () => "", onSubmit: async () => {}, onQuit: () => {} }) as unknown as Probe;
  p.active = true;
  p.render = () => {};
  p.quit = () => { p.cancelCtrlC(); p.active = false; };
  return p;
}

test("Ctrl+C: primo avvisa, secondo svuota la bozza, non esce", () => {
  const p = probe();
  p.buffer = "non perdere questa frase";
  p.feed("\x03");
  assert.equal(p.buffer, "non perdere questa frase");
  assert.match(p.layout().lines.join(" "), /Ctrl\+C ancora.*svuotare la bozza/);
  p.feed("\x03");
  assert.equal(p.buffer, "");
  assert.equal(p.active, true);
  p.feed("\x03");
  assert.equal(p.active, true);
  p.feed("\x03");
  assert.equal(p.active, false);
});

test("Ctrl+C: digitazione, paste, Esc e scadenza annullano la conferma", () => {
  for (const key of ["a", "\x1b[200~testo\x1b[201~", "\x1b", "\x1b[D"]) {
    const p = probe();
    p.feed("\x03");
    p.feed(key);
    assert.equal(p.ctrlCConfirmation, null);
    p.feed("\x03");
    assert.equal(p.active, true);
    p.cancelCtrlC();
  }
  const p = probe();
  p.feed("\x03");
  p.ctrlCConfirmation!.until = Date.now() - 1;
  p.feed("\x03");
  assert.equal(p.active, true);
  p.cancelCtrlC();
});

test("Ctrl+C: stop confermato mette in pausa la coda e conserva la bozza", () => {
  const p = probe();
  p.running = true;
  p.runAbort = new AbortController();
  p.buffer = "bozza";
  p.queue.add("non eseguire");
  p.feed("\x03");
  assert.equal(p.runAbort.signal.aborted, false);
  assert.equal(p.queue.length, 1);
  p.feed("\x03");
  assert.equal(p.runAbort.signal.aborted, true);
  assert.equal(p.queue.length, 1);
  assert.equal(p.queue.paused, true);
  assert.equal(p.buffer, "bozza");
});

test("Esc ferma subito il run e conserva la coda in pausa", async () => {
  const p = probe();
  p.running = true;
  p.runAbort = new AbortController();
  p.queue.add("non eseguire");
  p.feed("\x1b");
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(p.runAbort.signal.aborted, true);
  assert.equal(p.queue.length, 1);
  assert.equal(p.queue.paused, true);
});

test("Ctrl+C in una domanda annulla solo la domanda e ripristina la bozza", async () => {
  const p = probe();
  p.buffer = "bozza precedente";
  const answer = p.promptInput("Come procedere?");
  p.feed("\x03");
  assert.equal(await answer, null);
  assert.equal(p.buffer, "bozza precedente");
  assert.equal(p.active, true);
  assert.equal(p.ctrlCConfirmation, null);
});

test("Ctrl+C: cambio azione richiede una nuova conferma", () => {
  const p = probe();
  p.running = true;
  p.feed("\x03");
  p.running = false;
  p.feed("\x03");
  assert.equal(p.active, true);
  assert.equal(p.ctrlCConfirmation?.action, "quit");
  p.cancelCtrlC();
});

test("clipboard: selezione piattaforma e fallback esplicito, nessuna shell con testo", async () => {
  assert.equal(clipboardCommands("win32", {})[0]?.command, "powershell.exe");
  assert.equal(clipboardCommands("darwin", {})[0]?.command, "pbcopy");
  assert.deepEqual(clipboardCommands("linux", {}), []);
  const seen: string[] = [];
  const text = "frase 日本語\n$(non eseguire)  due spazi";
  assert.equal(await copyText(text, async (spec, input) => {
    assert.equal(input, text);
    assert.ok(!spec.args.join(" ").includes(text));
    seen.push(spec.command);
    return spec.command === "xclip";
  }, "linux", { WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0" }), true);
  assert.deepEqual(seen, ["wl-copy", "xclip"]);
  assert.equal(await copyText(text, async () => false, "darwin", {}), false);
});

test("clipboard helper: stdin Unicode, errore di processo e comando mancante", async () => {
  const text = "è 日本語\n$(&)  frase";
  assert.equal(await runClipboardCommand({ command: process.execPath, args: ["-e",
    `let s='';process.stdin.setEncoding('utf8');process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>process.exit(s===${JSON.stringify(text)}?0:1))`] }, text), true);
  assert.equal(await runClipboardCommand({ command: process.execPath, args: ["-e", "process.exit(1)"] }, text), false);
  assert.equal(await runClipboardCommand({ command: "talos-missing-clipboard-helper", args: [] }, text), false);
});

test("copy: ultima risposta testuale, mai ragionamento o testo dell'utente", () => {
  assert.equal(lastAssistantText([]), null);
  assert.equal(lastAssistantText([
    { role: "assistant", content: [{ type: "text", text: "**Risposta**\ncon codice" }] },
    { role: "user", content: [{ type: "text", text: "non copiare" }] },
    { role: "assistant", content: [] },
  ]), "**Risposta**\ncon codice");
});

test("guida: comandi registrati e formato leggibile in terminali stretti", () => {
  const names = builtinNames();
  for (const name of ["help", "commands", "copy", "rename", "new", "resume"]) {
    assert.ok(names.includes(name));
    assert.ok(QUICK_HELP.includes(`/${name}`));
  }
  for (const width of [32, 60, 100]) {
    const lines = renderMarkdown(QUICK_HELP, { width, theme: plain });
    assert.ok(lines.length > 10);
    assert.ok(lines.every((line) => terminalWidth(line) <= width), `limite ${width}`);
  }
});

test("benvenuto: istruzioni complete anche nei terminali stretti", () => {
  for (const width of [20, 32, 60, 120]) {
    const welcome = buildTerminalWelcome(width, plain);
    assert.ok(welcome.split("\n").every((line) => terminalWidth(line) < width));
    const words = welcome.replace(/\s+/g, " ");
    assert.match(words, /\/model Modello/);
    assert.match(words, /\/resume Chat recenti/);
    assert.match(words, /\/help Guida/);
    assert.doesNotMatch(words, /@|s-mtp/);
  }
});

test("testata: tutte le modalita' hanno etichette leggibili e non traboccano", () => {
  for (const permissions of ["normal", "acceptEdits", "auto"]) {
    for (const width of [28, 32, 60, 120]) {
      const lines = buildTerminalHeader({ model: "m", cwd: "/progetto-molto-lungo", permissions, width }, plain);
      assert.ok(lines.every((line) => terminalWidth(line) < width));
      if (width >= 60) assert.match(lines.join("\n"), /TALOS/);
      assert.doesNotMatch(lines.join("\n"), /AUTO|NORMAL|Chat:/);
      if (permissions.startsWith("auto")) assert.match(lines.join("\n"), /Revisione automatica/);
    }
  }
});

test("testata: identità chat riconoscibile, permessi e larghezza preservati", () => {
  for (const width of [32, 60, 120]) {
    const lines = buildTerminalHeader({ model: "provider/model", cwd: "/progetto", permissions: "normal", sessionLabel: "Correzione login", width }, plain);
    assert.equal(lines.length, 1);
    assert.ok(lines.every((line) => terminalWidth(line) < width));
    assert.match(lines[0]!, /Conferma azioni/);
    assert.doesNotMatch(lines.join("\n"), /Chat:|Correzione login|Progetto/);
  }
});
