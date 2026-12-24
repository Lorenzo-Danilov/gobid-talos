import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_ACQUA, GOBIDGROUP_WHITE } from "../src/tui/theme.js";
import { renderCommandPanel, type CommandHit } from "../src/tui/command-panel.js";
import { panelPalette } from "../src/tui/panel-kit.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { setLanguage } from "../src/tui/i18n.js";

setLanguage("it");
const options = [
  { key: "a", value: 1, label: "github", hint: "stdio", group: "Server", detail: "Connesso con 42 strumenti" },
  { key: "b", value: 2, label: "linear", hint: "http", group: "Server", detail: "Accesso richiesto", tone: "error" as const },
  { key: "c", value: 3, label: "Aggiungi", group: "Azioni", detail: "Nuovo server MCP", tone: "action" as const },
];
const render = (columns: number, spec = GOBIDGROUP_ACQUA, extra: object = {}, hits: CommandHit[] = []) =>
  renderCommandPanel({ title: "/mcp", commandList: true, options, index: 1, currentKey: "a", columns, rows: 24, pageSize: 10, query: "",
    theme: makeTheme(DEFAULT_UI, spec), ...extra }, hits);

test("groups get their own heading, the active row is marked and the current one has a dot", () => {
  const text = render(100).map(row => plainText(row));
  const server = text.findIndex(row => row.trim() === "SERVER"), actions = text.findIndex(row => row.trim() === "AZIONI");
  assert.ok(server > 0 && actions > server + 2, "two headings with a gap between groups");
  assert.match(text[server + 1]!, /● github stdio/);
  assert.match(text[server + 2]!, /^› +linear http/);
  assert.match(text[0]!, /◆ \/mcp/);
});

const longDetail = "Spiegazione lunga che non entra in una riga sola. ".repeat(6);
const longOptions = options.map((option, index) => ({ ...option, detail: `${index} ${longDetail}` }));

test("the details pane appears only when the list would cut the descriptions", () => {
  const card = `48;2;${panelPalette(GOBIDGROUP_ACQUA).card.join(";")}m`;
  assert.ok(!render(100, GOBIDGROUP_ACQUA, { options: longOptions }).some(row => row.includes(card)), "no pane below 110 columns");
  assert.ok(!render(150).some(row => row.includes(card)), "no pane when every description fits");
  const wide = render(150, GOBIDGROUP_ACQUA, { options: longOptions });
  assert.ok(wide.some(row => row.includes(card)), "the pane has its card background");
  const right = wide.map(row => plainText(row).slice(84));
  assert.ok(right.some(row => row.includes("linear")) && right.some(row => row.includes("Spiegazione lunga")) && right.some(row => row.includes("http")));
  assert.ok(wide.every(row => terminalWidth(row) === 149));
});

test("short lists have no search box until you type, long ones always show it", () => {
  const many = Array.from({ length: 9 }, (_, index) => ({ key: String(index), value: index, label: `voce ${index}`, detail: "breve" }));
  assert.ok(!render(100).some(row => plainText(row).includes("⌕")));
  assert.ok(render(100, GOBIDGROUP_ACQUA, { query: "git" }).some(row => plainText(row).includes("⌕ git")));
  assert.ok(render(100, GOBIDGROUP_ACQUA, { options: many }).some(row => plainText(row).includes("⌕")));
});

test("titles are words with the command aside, and bracketed actions lose the brackets", () => {
  const text = render(100, GOBIDGROUP_ACQUA, { title: "/permissions", options: [{ key: "n", value: 1, label: "[ Crea hook ]", detail: "Nuovo" }], index: 0 }).map(row => plainText(row));
  assert.match(text[0]!, /◆ Permessi\s+\/permissions/);
  assert.ok(text.some(row => /^› +Crea hook +Nuovo/.test(row)));
});

test("Tab is offered only when there is more to read", () => {
  assert.doesNotMatch(plainText(render(100).at(-1)!), /Tab/);
  assert.match(plainText(render(100, GOBIDGROUP_ACQUA, { options: longOptions }).at(-1)!), /Tab\s+leggi tutto/);
});

test("the panel is painted with the theme palette, light or dark", () => {
  for (const spec of [GOBIDGROUP_ACQUA, GOBIDGROUP_WHITE]) {
    const p = panelPalette(spec), rows = render(100, spec);
    assert.ok(rows[0]!.includes(`48;2;${p.header.join(";")}m`), `${spec.name}: header band`);
    assert.ok(rows.some(row => row.includes(`48;2;${p.focus.join(";")}m`)), `${spec.name}: focused row`);
    assert.ok(rows.some(row => row.includes(`38;2;${p.error.join(";")}m`)), `${spec.name}: error tone`);
  }
});

test("only the list rows are clickable and control values have their own targets", () => {
  const hits: CommandHit[] = [];
  render(150, GOBIDGROUP_ACQUA, { options: longOptions }, hits);
  assert.deepEqual(hits.filter(hit => hit.value === undefined).map(hit => hit.index), [0, 1, 2]);
  assert.ok(hits.every(hit => (hit.end ?? 0) < 100), "the details pane is not a click target");
  const controls: CommandHit[] = [];
  render(100, GOBIDGROUP_ACQUA, { rowControls: { values: () => ["low", "high"], current: () => "low", change() {} } }, controls);
  assert.deepEqual(controls.filter(hit => hit.value).map(hit => hit.value), ["low", "high"]);
});

test("the search field shows the query and the keys adapt to the mode", () => {
  const text = render(100, GOBIDGROUP_ACQUA, { query: "lin" }).map(row => plainText(row));
  assert.ok(text.some(row => /⌕ lin▏/.test(row)));
  assert.match(text.at(-1)!, /Ctrl\+U\s+pulisci/);
  const message = render(100, GOBIDGROUP_ACQUA, { messageView: true }).map(row => plainText(row));
  assert.match(message.join("\n"), /Accesso richiesto/);
  assert.match(message.at(-1)!, /Esc\s+chiudi/);
});
