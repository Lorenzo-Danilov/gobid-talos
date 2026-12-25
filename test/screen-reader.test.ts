import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TalosUiConfig } from "../src/core/config.js";
import { makeTheme } from "../src/tui/branding.js";
import { instantFrameEnabled } from "../src/tui/instant-frame.js";
import type { LinearDialog } from "../src/tui/linear-select.js";
import { screenReaderWanted } from "../src/tui/screen-reader-env.js";
import { LinearWriter, linearText } from "../src/tui/screen-reader.js";
import { selectOption } from "../src/tui/selector.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
const link = (label: string, href: string) => "\x1b]8;;" + href + "\x1b\\" + label + "\x1b]8;;\x1b\\";
const glyph = (...codes: number[]) => String.fromCodePoint(...codes);

function dialog(answers: readonly (string | null)[], pause = 0): { readonly linear: LinearDialog; readonly said: string[] } {
  const said: string[] = [], queue = [...answers];
  return { said, linear: { say: text => { said.push(text); }, ask: async label => {
    said.push(label); if (pause) await new Promise(resolve => setTimeout(resolve, pause));
    return queue.length ? queue.shift()! : null; } } };
}
const control = (linear: LinearDialog) => ({ linear, pause() {}, resume() {}, write() {}, setOverlay() { assert.fail("no drawing in linear mode"); } });
const common = (linear: LinearDialog) => ({ ctl: control(linear), theme, terminalColumns: () => 80 });

test("text loses frames, colours and symbols and keeps words and addresses", () => {
  const box = glyph(0x2502), corner = glyph(0x256d, 0x2500, 0x2500), spinner = glyph(0x280b);
  assert.equal(linearText("\x1b[31m" + corner + " Titolo\x1b[0m").trim(), "Titolo");
  assert.equal(linearText(box + " nome " + box + " valore " + box).trim(), "nome | valore");
  assert.equal(linearText(spinner + " lavoro").trim(), "lavoro");
  assert.equal(linearText(link("guida", "https://esempio.it/a")), "guida (https://esempio.it/a)");
  assert.equal(linearText("fatto " + link("[ copia ]", "talos-copy:1")).trim(), "fatto");
  assert.equal(linearText("perché no? 1 < 2"), "perché no? 1 < 2");
});

test("streamed pieces keep their spaces and blank lines never pile up", () => {
  let out = "";
  const writer = new LinearWriter(text => { out += text; });
  writer.write("\n\n\nCiao "); writer.write("mondo"); writer.write("\n\n\n\nfine\n"); writer.line("avviso");
  assert.equal(out, "Ciao mondo\n\nfine\navviso\n");
});

test("permissions are announced and only an explicit number after reading gives consent", async () => {
  const options = [{ key: "yes", label: "Si", detail: "", value: true }, { key: "no", label: "No", detail: "", value: false }];
  const ask = async (answers: readonly (string | null)[], pause: number) => {
    const d = dialog(answers, pause);
    const choice = await selectOption({ ...common(d.linear), title: "Eseguo?", hint: "rm cartella", permission: true, currentKey: "yes", options });
    return { value: choice?.value, said: d.said.join("\n") };
  };
  assert.equal((await ask([""], 0)).value, undefined);
  assert.equal((await ask([null], 0)).value, undefined);
  assert.equal((await ask(["si", "Si", ""], 450)).value, undefined, "words never approve");
  assert.equal((await ask(["1", ""], 0)).value, undefined, "an answer typed before the question does not count");
  const approved = await ask(["1"], 450);
  assert.equal(approved.value, true);
  assert.match(approved.said, /Eseguo\?[\s\S]*rm cartella[\s\S]*1\. Si/);
  const stopped = new AbortController(); stopped.abort();
  assert.equal(await selectOption({ ...common(dialog(["1"]).linear), title: "x", permission: true, signal: stopped.signal, options }), null);
});

test("long lists are searched and continued, numbers follow the filtered list", async () => {
  const options = Array.from({ length: 60 }, (_, i) => ({ label: "modello-" + (i + 1), detail: "", value: i + 1 }));
  const found = dialog(["modello-42", "1"]);
  assert.equal((await selectOption({ ...common(found.linear), title: "Modelli", options }))?.value, 42);
  const paged = dialog(["+", "99", "30"]);
  assert.equal((await selectOption({ ...common(paged.linear), title: "Modelli", options }))?.value, 30);
  assert.match(paged.said.join("\n"), /26\. modello-26/);
});

test("settings rows are changed by number and messages are read without questions", async () => {
  let value = "basso";
  const rows = dialog(["1", "2", ""]);
  assert.equal(await selectOption({ ...common(rows.linear), title: "Impostazioni", options: [{ label: "Dettaglio", detail: "", value: "d" }],
    rowControls: { values: () => ["basso", "alto"], current: () => value, change: (_option, next) => { value = next; } } }), null);
  assert.equal(value, "alto");
  assert.match(rows.said.at(-2)!, /Dettaglio, alto/);
  const message = dialog([]);
  await selectOption({ ...common(message.linear), title: "Avviso", messageView: true, options: [{ label: "", detail: "testo intero", value: 0 }] });
  assert.deepEqual(message.said, ["Avviso", "testo intero"]);
});

test("the mode comes from the variable or from the saved setting and removes the first drawing", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-reader-")), env = { TALOS_CONFIG_DIR: dir };
  assert.equal(screenReaderWanted(env), false);
  assert.equal(screenReaderWanted({ ...env, TALOS_SCREEN_READER: "1" }), true);
  mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "config.json"), JSON.stringify({ ui: { screenReader: true } }));
  assert.equal(screenReaderWanted(env), true);
  assert.equal(screenReaderWanted({ ...env, TALOS_NO_GLOBAL_CONFIG: "1" }), false);
  const tty = { isTTY: true, setRawMode() {}, write: () => true } as never;
  assert.equal(instantFrameEnabled([], env, tty, tty), false);
});

test("a spoken permission names the folder to delete and the invisible characters", async () => {
  const d = dialog([""], 0), hidden = String.fromCodePoint(0x202e);
  await selectOption({ ...common(d.linear), title: "Eseguo?", hint: "rm -r dati" + hidden, permission: true, permissionFolders: ["/tmp/progetto"], options: [{ key: "yes", label: "Si", detail: "", value: true }] });
  const said = d.said.join("\n");
  assert.match(said, /\/tmp\/progetto/);
  assert.match(said, /rm -r dati<U\+202E>/);
});
