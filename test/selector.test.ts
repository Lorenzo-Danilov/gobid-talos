import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTheme } from "../src/tui/branding.js";
import type { TalosUiConfig } from "../src/core/config.js";
import { GOBIDGROUP_DARK, GOBIDGROUP_LIGHT } from "../src/tui/theme.js";
import { filterOptions, pickerPageSize, renderSelector } from "../src/tui/selector.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const options = Array.from({ length: 40 }, (_, i) => ({
  key: String(i), value: i, label: `/voce-${i}`, group: "Attività", hint: "[prima|dopo]",
  detail: `Descrizione ${i} con testo esteso, accenti e nomi Unicode 日本語. ` + "Dettaglio completo. ".repeat(15) + "FINE",
}));
const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);

test("commands cover chat and separate header, striped descriptions and footer", () => {
  for (const rows of [8, 24, 50]) {
    const frame = renderSelector({ title: "Commands", commandList: true, striped: true,
      wide: true, options, index: 0, columns: 100, rows, pageSize: rows - 8, query: "", theme });
    assert.equal(frame.length, rows - 1);
    assert.match(plainText(frame[0]!), /◆ Commands/);
    assert.match(plainText(frame[1]!), /⌕/);
    assert.match(plainText(frame.at(-2)!), /─/);
    if (rows >= 24) {
      const first = frame.findIndex(row => plainText(row).startsWith("›"));
      assert.match(plainText(frame[first]!), /\/voce-0 \[prima\|dopo\]\s+Descrizione 0/);
      assert.match(plainText(frame[first + 1]!), /\/voce-1 \[prima\|dopo\]\s+Descrizione 1/);
    }
    assert.ok(frame.every(line => terminalWidth(line) < 100));
  }
});

test("model picker fills the viewport, preserves current model and shows provider details", () => {
  const models = options.map((option, i) => ({ ...option, label: `Model ${i}`, group: "Provider",
    detail: `Context 200k · Input $1 / 1M · Output $5 / 1M · MODEL-${i}` }));
  for (const columns of [20, 48, 80, 140]) for (const rows of [8, 12, 24, 50]) {
    const frame = renderSelector({ title: "Models", modelList: true, options: models,
      index: 39, currentKey: "38", columns, rows, pageSize: Math.max(1, rows - 13), query: "", theme });
    assert.equal(frame.length, rows - 1);
    assert.ok(frame.every(line => terminalWidth(line) < columns));
    const text = plainText(frame.join("\n"));
    assert.match(text, /›\s+Model 39/);
    if (rows >= 24 && columns >= 80) {
      assert.match(text, /● Model 38/);
      assert.match(text, /Input \$1 \/ 1M/);
      assert.match(text, /Provider/);
    }
  }
  const filtered = filterOptions(models, "provider model 39");
  assert.equal(filtered.length, 1);
  const empty = renderSelector({ title: "Models", modelList: true, options: [], index: 0,
    columns: 80, rows: 24, pageSize: 11, query: "unknown", theme });
  assert.equal(empty.length, 23);
  assert.match(plainText(empty.join("\n")), /0 \/ 0/);
  const details = renderSelector({ title: "Models", modelList: true, options: models, index: 39,
    columns: 80, rows: 24, pageSize: 11, details: true, theme });
  assert.match(plainText(details.join("\n")), /MODEL-39/);
});

test("selector: cerca anche categoria e sintassi senza richiedere gli accenti", () => {
  assert.equal(filterOptions(options, "attivita dopo").length, options.length);
  assert.equal(filterOptions(options, "voce-39 attivita")[0]?.value, 39);
  assert.equal(filterOptions(options, "non presente").length, 0);
});

test("selector: elenco, ricerca e dettagli rispettano il viewport dopo un resize", () => {
  for (const spec of [GOBIDGROUP_DARK, GOBIDGROUP_LIGHT]) {
    for (const columns of [16, 28, 48, 80, 120]) {
      for (const rows of [8, 12, 18, 24, 40]) {
        for (const details of [false, true]) {
          for (const list of [options, []]) {
            const frame = renderSelector({ title: "Comandi e impostazioni", options: list, index: 39,
              query: "Una ricerca molto lunga 日本語", totalCount: 40, details, detailOffset: 100_000,
              columns, pageSize: pickerPageSize(rows, true), theme: makeTheme({} as TalosUiConfig, spec), wide: true,
            });
            assert.ok(frame.length <= rows - 3, `${columns}x${rows}: ${frame.length} righe`);
            for (const line of frame) assert.ok(terminalWidth(line) < columns, `${columns}: ${plainText(line)}`);
          }
        }
      }
    }
  }
});

test("selector: i dettagli conservano il testo intero fino all'ultima riga", () => {
  const base = { title: "Comandi", options, index: 0, columns: 48, pageSize: 5, theme };
  assert.doesNotMatch(plainText(renderSelector(base).join("\n")), /FINE/);
  assert.match(plainText(renderSelector({ ...base, details: true }).join("\n")), /prima\|dopo/);
  assert.match(plainText(renderSelector({ ...base, details: true, detailOffset: 10_000 }).join("\n")), /FINE/);
});

test("selector: il valore corrente resta distinto dal cursore anche con chiave vuota", () => {
  const items = [{ key: "", value: 0, label: "Default", detail: "Automatico" }, ...options];
  const frame = plainText(renderSelector({ title: "Scelta", options: items, index: 1,
    currentKey: "", columns: 80, pageSize: 7, theme,
  }).join("\n"));
  assert.match(frame, /● Default/);
  assert.match(frame, /›\s+\/voce-0/);
});

test("resume list keeps dates before titles, uses full height and bounds Unicode rows", () => {
  const sessions = options.map((option, i) => ({ ...option, age: `${i + 1}d ago`, label: `Session ${i} ??? long title` }));
  for (const columns of [20, 48, 80, 140]) for (const rows of [12, 24, 50]) {
    const pageSize = rows - 8;
    const frame = renderSelector({ title: "Resume a previous session", sessionList: true,
      options: sessions, index: 39, columns, pageSize, query: "", theme });
    assert.equal(frame.length, rows - 1);
    assert.ok(frame.every(line => terminalWidth(line) < columns));
    const text = plainText(frame.join("\n"));
    if (columns >= 48) assert.match(text, /40d ago/);
    assert.match(text, /40 \/ 40/);
    if (columns >= 48) assert.match(text, /40d ago\s+Session 39/);
  }
  const filtered = filterOptions(sessions, "session 39");
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0]?.value, 39);
  const none = plainText(renderSelector({ title: "Resume", sessionList: true, options: [],
    index: 0, columns: 80, pageSize: 16, query: "missing", totalCount: 40, theme }).join("\n"));
  assert.match(none, /No matching sessions|Nessuna sessione corrispondente/);
  assert.match(none, /0 \/ 0/);
});
