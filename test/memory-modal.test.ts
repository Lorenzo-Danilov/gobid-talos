import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { MemoryModalScreen, memoryLinks, projectMemoryLibrary, type MemoryLibrary, type MemoryView } from "../src/tui/memory-modal.js";
import { memoryCard, memoryLinkHref } from "../src/tui/memory-card.js";
import { detailEntry } from "../src/tui/detail-modal.js";
import { renderLinkButtons } from "../src/tui/link-button.js";
import { buildConfig } from "../src/core/config.js";
import { makeTheme } from "../src/tui/branding.js";
import { saveMemory } from "../src/core/project-memory.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const view = (name: string, body: string, extra: Partial<MemoryView> = {}): MemoryView => ({ name, title: name, description: "desc " + name, type: "project", body, ...extra });
const memories = [
  view("alfa", "Vedi [[beta]] e [[gamma]].\n" + Array.from({ length: 60 }, (_, i) => `riga ${i + 1}`).join("\n"), { supersedes: ["vecchia"] }),
  view("beta", "Corpo beta, torna a [[alfa]]."),
  view("gamma", "Corpo gamma."),
];
const library: MemoryLibrary = { list: () => memories, read: name => memories.find(item => item.name === name) };
const render = (body: string, width: number) => body.split("\n").map(row => row.slice(0, width));
const open = (start = memories[0]!, close = () => {}) => new MemoryModalScreen({ start: { ...start, title: "Titolo salvato" }, library, render, close, backdrop: ["chat dietro"] });
const plain = (screen: MemoryModalScreen, width = 100, height = 30) => screen.render(width, height).map(plainText);
const at = (rows: readonly string[], text: string): { x: number; y: number } => {
  const y = rows.findIndex(row => row.includes(text));
  assert.ok(y >= 0, `missing ${text}`);
  return { x: terminalWidth(rows[y]!.slice(0, rows[y]!.indexOf(text))) + 2, y: y + 1 };
};

test("the memory window shows header, type, clickable link chips, body, scrollbar and navigation buttons inside the width", () => {
  const screen = open();
  const rows = plain(screen);
  assert.ok(rows.some(row => row.includes("chat dietro")));
  assert.ok(rows.some(row => /Memori(e|es) › alfa\s+1\/3/.test(row)));
  assert.ok(rows.some(row => row.includes("Titolo salvato")) && rows.some(row => row.includes("desc alfa")));
  assert.ok(rows.some(row => /#(progetto|project)/.test(row)));
  assert.ok(rows.some(row => row.includes("↗ beta") && row.includes("↗ gamma") && row.includes("↺ vecchia")));
  assert.ok(rows.some(row => row.includes("┃")), "long memories show a scrollbar");
  assert.ok(rows.some(row => /Precedente|Previous/.test(row) && /Esc (Chiudi|Close)/.test(row)));
  for (const width of [100, 60, 30]) for (const row of open().render(width, 24)) assert.ok(terminalWidth(row) <= width, `row wider than ${width}`);
});

test("Tab focuses a link, Enter opens it and Backspace goes back; arrows move between memories", () => {
  const screen = open();
  screen.key("", { name: "tab" });
  screen.key("", { name: "return" });
  assert.equal(screen.memory.name, "beta");
  assert.ok(plain(screen).some(row => row.includes("alfa › beta")));
  screen.key("", { name: "backspace" });
  assert.equal(screen.memory.name, "alfa");
  screen.key("", { name: "right" });
  assert.equal(screen.memory.name, "beta");
  screen.key("]", {});
  assert.equal(screen.memory.name, "gamma");
  screen.key("", { name: "right" });
  assert.equal(screen.memory.name, "alfa", "navigation wraps around");
  screen.key("", { name: "left" });
  assert.equal(screen.memory.name, "gamma");
  assert.equal(screen.key("", { name: "escape" }), "close");
});

test("clicking a chip, a [[link]] in the body and the footer buttons navigates; a missing memory shows a notice", () => {
  let closed = 0;
  const screen = open(memories[0], () => { closed++; });
  let rows = plain(screen);
  const chip = at(rows, "↗ gamma");
  assert.equal(screen.pointer(chip.x, chip.y, false), true, "hover repaints");
  screen.pointer(chip.x, chip.y, true);
  assert.equal(screen.memory.name, "gamma");
  rows = plain(screen);
  const back = at(rows, "← ");
  screen.pointer(back.x, back.y, true);
  assert.equal(screen.memory.name, "alfa");
  rows = plain(screen);
  const inBody = at(rows, "[[beta]]");
  screen.pointer(inBody.x + 2, inBody.y, true);
  assert.equal(screen.memory.name, "beta");
  screen.key("", { name: "backspace" });
  rows = plain(screen);
  const missing = at(rows, "↺ vecchia");
  screen.pointer(missing.x, missing.y, true);
  assert.equal(screen.memory.name, "alfa");
  assert.ok(plain(screen).some(row => /(Memoria non trovata|Memory not found): vecchia/.test(row)));
  rows = plain(screen);
  const close = at(rows, "Esc ");
  screen.pointer(close.x, close.y, true);
  assert.equal(closed, 1);
  screen.pointer(1, 1, true);
  assert.equal(closed, 2, "a click outside the window closes it");
});

test("scrolling reaches the end and the position is shown", () => {
  const screen = open();
  plain(screen, 100, 24);
  screen.key("", { name: "end" });
  const rows = plain(screen, 100, 24);
  assert.ok(rows.some(row => row.includes("riga 60")));
  assert.ok(rows.some(row => /\d+-61\/61/.test(row)));
});

test("the project library reads the real memory files and the card tags link to them", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-memory-modal-"));
  try {
    saveMemory(dir, { name: "waf-eccezione-crm", description: "eccezione CRM", type: "project", body: "Corpo CRM." });
    saveMemory(dir, { name: "waf-nome", description: "nome procedura", type: "project", body: "Vedi [[waf-eccezione-crm]]." });
    const lib = projectMemoryLibrary(dir)!;
    assert.deepEqual(lib.list().map(item => item.name), ["waf-eccezione-crm", "waf-nome"]);
    assert.equal(lib.read("waf-eccezione-crm")?.body, "Corpo CRM.");
    assert.equal(lib.read("../fuori"), undefined);
    assert.deepEqual(memoryLinks(lib.read("waf-nome")!.body), ["waf-eccezione-crm"]);
    const source = { render, library: lib };
    const theme = makeTheme(buildConfig({ cwd: process.cwd(), env: { TALOS_NO_GLOBAL_CONFIG: "1" } }).ui);
    const card = memoryCard({ name: "waf-nome", type: "project", description: "d", body: "Vedi [[waf-eccezione-crm]]." }, 100, theme,
      { href: "talos-detail:1", linkHref: name => memoryLinkHref(name, source) })!;
    const links = renderLinkButtons(card.preview).links;
    assert.equal(links.length, 1);
    for (const row of card.preview) assert.equal(terminalWidth(row), 99);
    const screen = detailEntry(links[0]!.href)!.screen!([], () => {}) as MemoryModalScreen;
    assert.equal(screen.memory.name, "waf-eccezione-crm");
    assert.equal(screen.memory.body, "Corpo CRM.");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
