import { test } from "node:test";
import assert from "node:assert/strict";
import { renderQuestion, renderQuestionChoices } from "../src/tui/question.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { makeTheme } from "../src/tui/branding.js";
import type { TalosUiConfig } from "../src/core/config.js";
import { GOBIDGROUP_DARK, GOBIDGROUP_LIGHT } from "../src/tui/theme.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { selectOption } from "../src/tui/selector.js";
import { stdin, stdout } from "node:process";

const question = "Preferisci applicare la modifica soltanto al pulsante principale oppure anche agli altri pulsanti della pagina?\n"
  + "La seconda scelta rende uniforme il colore in tutte le schermate, comprese quelle con nomi 日本語. FINE_DOMANDA";
const choices = [
  { label: "Modifica soltanto il pulsante principale della pagina corrente", detail: "" },
  { label: "Applica il colore a tutti i pulsanti, incluse le schermate secondarie. FINE_SCELTA", detail: "" },
];

test("domanda libera: testo e paragrafi completi, senza troncamento o sequenze terminale", () => {
  for (const spec of [GOBIDGROUP_DARK, GOBIDGROUP_LIGHT]) {
    const theme = makeTheme({} as TalosUiConfig, spec);
    for (const columns of [16, 32, 48, 80, 120]) {
      const shown = renderQuestion(question + "\x1b[2J\x1b]0;evil\x07", theme, columns);
      const rows = plainText(shown).trimEnd().split("\n");
      assert.ok(rows.length > 2);
      for (const row of rows) assert.ok(terminalWidth(row) < columns, `${columns}: ${row}`);
      const reconstructed = rows.map(row => row.replace(/^  \? |^    /, "")).join("").replace(/\s+/g, "");
      assert.equal(reconstructed, question.replace(/\s+/g, ""));
      assert.doesNotMatch(shown, /evil|\x1b\[2J/);
    }
  }
});

test("domanda con opzioni: va a capo; tutte le righe restano raggiungibili dopo resize e scorrimento", () => {
  for (const spec of [GOBIDGROUP_DARK, GOBIDGROUP_LIGHT]) {
    for (const columns of [16, 32, 48, 80, 120]) {
      for (const rows of [7, 12, 23, 39]) {
        const opts = { title: question, options: choices, index: 1, columns, rows,
          theme: makeTheme({} as TalosUiConfig, spec) };
        const first = renderQuestionChoices({ ...opts, offset: 0 });
        const pages: string[] = [];
        for (let offset = 0; offset <= first.maxOffset + first.pageSize; offset += first.pageSize) {
          const view = renderQuestionChoices({ ...opts, offset });
          assert.ok(view.lines.length <= rows, `${columns}x${rows}: ${view.lines.length}`);
          for (const row of view.lines) assert.ok(terminalWidth(row) < columns, `${columns}: ${plainText(row)}`);
          pages.push(...view.lines.slice(1, 1 + view.pageSize).map(line => plainText(line).replace(/^ [› ] \d /, "")));
        }
        const all = pages.join("").replace(/\s+/g, "");
        assert.ok(all.includes("FINE_DOMANDA"));
        assert.ok(all.includes("FINE_SCELTA"));
        assert.ok(first.ranges[1]!.end > first.ranges[1]!.start + 1 || columns >= 120);
        const resized = renderQuestionChoices({ ...opts, offset: 100_000 });
        assert.equal(resized.offset, resized.maxOffset);
      }
    }
  }
});

test("domanda libera: istruzioni sopra l'input a capo, testi lunghi scorrevoli e bozza conservata", async () => {
  for (const columns of [32, 48, 80]) {
    const input = new BottomInput({ promptText: () => ">", footerLines: () => [], hint: () => "",
      completion: () => null, onSubmit: async () => {}, onQuit: () => {} });
    const probe = input as unknown as { active: boolean; buffer: string; log: string[]; cols(): number; rows(): number;
      render(): void; feed(text: string): void; layout(): { lines: string[]; inputStart: number; cursorRow: number } };
    probe.active = true;
    probe.buffer = "bozza conservata";
    probe.cols = () => columns;
    probe.rows = () => 12;
    probe.render = () => {};
    const answer = input.promptInput(question.repeat(3));
    const view = probe.layout();
    for (const line of [...probe.log, ...view.lines]) assert.ok(terminalWidth(line) < columns);
    assert.match(probe.log.join(" "), /FINE_DOMANDA/);
    assert.ok(view.inputStart < 11);
    assert.equal(view.cursorRow, view.inputStart);
    probe.feed("seconda scelta\r");
    assert.equal(await answer, "seconda scelta");
    assert.equal(probe.buffer, "bozza conservata");
  }
});

test("domanda con opzioni: paginazione, scelta, resize e chiusura attraverso il selettore reale", async () => {
  const saved: Array<{ object: object; key: string; descriptor?: PropertyDescriptor }> = [];
  const set = (object: object, key: string, value: unknown) => {
    saved.push({ object, key, descriptor: Object.getOwnPropertyDescriptor(object, key) });
    Object.defineProperty(object, key, { value, configurable: true, writable: true });
  };
  set(stdin, "isTTY", true); set(stdout, "isTTY", true); set(stdout, "rows", 12);
  set(stdin, "setRawMode", () => stdin);
  let overlay: string[] | null = null;
  let columns = 32;
  let resumed = 0;
  const sequences: Record<string, string> = {
    pagedown: "\x1b[6~", home: "\x1b[H", down: "\x1b[B",
    return: "\r", escape: "\x1b", interrupt: "\x03",
  };
  const key = (name: string) => stdin.emit("data", Buffer.from(sequences[name]!));
  const open = () => selectOption({ title: question, question: true, options: choices.map((item, value) => ({ ...item, value })),
    theme: makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK), terminalColumns: () => columns,
    ctl: { pause: () => {}, resume: () => { resumed++; }, write: () => {}, setOverlay: rows => { overlay = rows; } },
  });
  try {
    const selected = open();
    const first = plainText(overlay!.join("\n"));
    key("pagedown");
    assert.notEqual(plainText(overlay!.join("\n")), first);
    key("home");
    assert.equal(plainText(overlay!.join("\n")), first);
    key("down");
    assert.match(plainText(overlay!.join("\n")), /› 2/);
    columns = 48; stdout.emit("resize");
    assert.ok(overlay!.every(row => terminalWidth(row) < columns));
    key("return");
    assert.equal((await selected)?.value, 1);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(overlay, null);
    const cancelled = open();
    key("escape");
    assert.equal(await cancelled, null);
    assert.equal(resumed, 2);
  } finally {
    key("interrupt");
    for (const { object, key, descriptor } of saved.reverse()) {
      if (descriptor) Object.defineProperty(object, key, descriptor);
      else Reflect.deleteProperty(object, key);
    }
  }
});
