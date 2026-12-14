import { test } from "node:test";
import assert from "node:assert/strict";
import { buildConfig } from "../src/core/config.js";
import { makeTheme } from "../src/tui/branding.js";
import { memoryCard, memoryCardRows, memoryCardTags, savedMemoryInput, writeMemoryCard } from "../src/tui/memory-card.js";
import { DetailModalScreen, detailEntry, plainDetailBody, registerDetail } from "../src/tui/detail-modal.js";
import { renderLinkButtons } from "../src/tui/link-button.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { readableToolSummary } from "../src/tui/readable-tool-presentation.js";
import { toolArg, toolLabel } from "../src/tui/tool-presentation.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { BottomInput } from "../src/tui/bottom-input.js";

const theme = makeTheme(buildConfig({ cwd: process.cwd(), env: { TALOS_NO_GLOBAL_CONFIG: "1" } }).ui);
const input = { name: "waf-esenzione-nome-procedura", title: "WAF: esenzione nome procedura", description: "WAF 1703-1705: il nome della procedura va escluso",
  body: "Il WAF blocca il campo nome.\n\n**Why:** regola 1703.\n**How to apply:** aggiungere l'esenzione.\nRiga cinque.\nRiga sei." };
const body = Array.from({ length: 40 }, (_, i) => `riga ${i + 1}`).join("\n");

test("a saved memory becomes a card styled like the memory window: header band, type chip, link chips, three preview lines and the button inside", () => {
  const original = getLanguage();
  try {
    setLanguage("en");
    const tagged = { ...input, type: "project", body: "Vedi [[waf-eccezione-crm]].\n" + input.body };
    const card = memoryCard(tagged, 80, theme, { href: "talos-detail:7", linkHref: name => "talos-detail:link-" + name })!;
    const plain = card.preview.map(row => plainText(row).trim());
    assert.match(plain[1]!, /^WAF: esenzione nome procedura\s+#project$/);
    assert.equal(plain[2], "WAF 1703-1705: il nome della procedura va escluso");
    assert.ok(plain.some(row => row === "Links  ↗ waf-eccezione-crm"));
    assert.deepEqual(plain.filter(row => /Vedi|blocca|^$/.test(row)).filter(Boolean), ["Vedi [[waf-eccezione-crm]].", "Il WAF blocca il campo nome."]);
    assert.ok(plain.includes("…"));
    assert.notEqual(card.preview[1]!.match(/\x1b\[48;2;[0-9;]+m/)![0], card.preview.at(-1)!.match(/\x1b\[48;2;[0-9;]+m/)![0], "the header band has its own background");
    for (const row of [...card.preview, card.button!, card.end]) { assert.match(row, /\x1b\[48;2;/); assert.equal(terminalWidth(row), 79); }
    assert.equal(card.hidden, 4);
    assert.deepEqual(renderLinkButtons(card.preview).links.map(link => link.href), ["talos-detail:link-waf-eccezione-crm"]);
    assert.deepEqual(renderLinkButtons([card.button!]).links.map(link => link.href), ["talos-detail:7"]);
    assert.match(plainText(card.button!), /\[ Show saved memory · \+4 lines \]  click a link to open it/);
    const log: string[] = [];
    writeMemoryCard({ write: text => log.push(...text.replace(/\n$/, "").split("\n")) }, card);
    assert.deepEqual(memoryCardRows(card), log);
    assert.ok(memoryCardRows(card).every(row => !row.includes("\n")));
    assert.equal(log[0], ""); assert.equal(log.at(-1), "");
  } finally { setLanguage(original); }
  const short = memoryCard({ name: "x", body: "una riga" }, 60, theme, { href: "talos-detail:8" })!;
  assert.match(plainText(short.button!).trim(), /^\[ (Mostra memoria salvata|Show saved memory) \]$/);
  assert.equal(short.preview.some(row => plainText(row).trim() === "…"), false);
  assert.deepEqual(savedMemoryInput("execute", { mode: "call", tool: "memory_save", args: input }), input);
  assert.equal(savedMemoryInput("execute", { mode: "call", tool: "memory_read", args: input }), undefined);
  assert.equal(memoryCard({}, 60, theme), null);
  for (const row of memoryCard({ ...input, type: "feedback", body: "parola ".repeat(40) }, 30, theme)!.preview) assert.ok(terminalWidth(row) <= 29);
});

test("the details modal floats over the dimmed chat, scrolls and closes with Esc", () => {
  const href = registerDetail({ title: "Titolo memoria", subtitle: "descrizione", body: plainDetailBody(body) });
  const entry = detailEntry(href)!;
  const screen = new DetailModalScreen(entry, Array.from({ length: 24 }, (_, i) => `\x1b[31mchat ${i}\x1b[0m`));
  const first = screen.render(100, 24).map(plainText);
  assert.equal(first.length, 24);
  assert.ok(first.some(row => row.includes("chat 0")), "the chat stays visible behind");
  assert.ok(first.some(row => row.includes("Titolo memoria")) && first.some(row => row.includes("riga 1 ")));
  assert.ok(!first.some(row => row.includes("riga 40")));
  assert.ok(first.some(row => /1-\d+\/40/.test(row)));
  screen.key("", { name: "end" });
  const last = screen.render(100, 24).map(plainText);
  assert.ok(last.some(row => row.includes("riga 40")) && !last.some(row => row.includes("riga 1 ")));
  screen.scroll(-1000);
  assert.ok(screen.render(100, 24).map(plainText).some(row => row.includes("riga 1 ")));
  for (const row of screen.render(60, 12)) assert.ok(terminalWidth(row) <= 60);
  assert.equal(screen.key("", { name: "escape" }), "close");
  assert.equal(detailEntry("talos-detail:999999"), undefined);
});

test("clicking the Show details button in the chat opens the modal", () => {
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async () => {}, onQuit: () => {} });
  const href = registerDetail({ title: "Memoria", body: plainDetailBody(body) });
  const shown: unknown[] = [];
  const probe = input as unknown as { active: boolean; linkButtons: { row: number; start: number; end: number; href: string }[]; paintedRows: string[]; render(): void; showScreen(screen: unknown): void; mouse?: unknown };
  probe.active = true; probe.render = () => {};
  probe.showScreen = screen => { shown.push(screen); };
  probe.paintedRows = ["chat"];
  probe.linkButtons = [{ row: 3, start: 4, end: 30, href }];
  (input as unknown as { feed(text: string): void }).feed("\x1b[<0;10;3M");
  assert.equal(shown.length, 1);
  assert.ok(shown[0] instanceof DetailModalScreen);
});

test("the memory_save row shows a readable label, the memory name and a short outcome instead of raw JSON and paths", () => {
  const original = getLanguage();
  try {
    setLanguage("it");
    const call = { type: "tool_call" as const, id: "1", name: "memory_save", input };
    assert.equal(toolLabel("memory_save"), "Memoria salvata");
    assert.equal(toolArg(call), "WAF: esenzione nome procedura");
    assert.equal(readableToolSummary(call, "memoria creata: /home/u/.talos/projects/p/memory/waf.md\nMEMORY.md: - [x](waf.md)"), "creata · waf.md");
  } finally { setLanguage(original); }
});

test("memory_save through execute renders the separate memory card instead of the raw path and the generic Show details", () => {
  const call = { tool: "execute", state: "ok", input: { mode: "call", tool: "memory_save", args: input }, output: "memoria creata: /home/u/.talos/projects/p/memory/waf.md\nMEMORY.md: - [x](waf.md)" };
  const ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit() {},
    review: { toolEntry: (id: string) => id === "m1" ? call : undefined } as never,
    operationRow: (_state, label) => "● " + label,
    toolCardRows: (callId, name, args, columns) => { const memory = savedMemoryInput(name, args); return memory ? memoryCardRows(memoryCard(memory, columns, theme, { href: "talos-detail:" + callId })!) : undefined; } });
  const p = ui as unknown as { active: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; paint(rows: readonly string[]): void };
  p.active = true; p.cols = () => 100; p.rows = () => 30; p.paint = rows => { p.paintedRows = rows; };
  ui.write("● Memoria salvata WAF\nmemoria creata: /home/u/.talos/projects/p/memory/waf.md\n");
  ui.registerToolRegion(0, 2, "m1");
  ui.refresh();
  const chat = p.paintedRows.map(plainText).join("\n");
  assert.match(chat, /WAF 1703-1705: il nome della procedura va escluso/);
  assert.match(chat, /Il WAF blocca il campo nome\./);
  assert.match(chat, /Mostra memoria salvata|Show saved memory/);
  assert.doesNotMatch(chat, /\/home\/u\/\.talos|\+ Show details/);
});

test("the card and the modal show the memory tags: type, [[links]], replaced memories and source", () => {
  const original = getLanguage();
  try {
    setLanguage("en");
    const tagged = { ...input, type: "project", source: "utente", supersedes: ["waf-vecchia"], body: "Vedi [[waf-regole]] e [[deploy-ae]].\nAltro [[waf-regole]]." };
    assert.equal(memoryCardTags(tagged), "#project · links: waf-regole, deploy-ae · replaces: waf-vecchia · source: utente");
    const rows = memoryCard(tagged, 120, theme)!.preview.map(row => plainText(row).trim());
    assert.ok(rows.some(row => /#project$/.test(row)));
    assert.ok(rows.includes("Links  ↗ waf-regole   ↗ deploy-ae   ↺ waf-vecchia   · source: utente"));
    assert.equal(memoryCardTags({ name: "x", body: "y" }), "");
    const href = registerDetail({ title: "T", meta: memoryCardTags(tagged), body: plainDetailBody("b") });
    assert.ok(new DetailModalScreen(detailEntry(href)!).render(100, 20).map(plainText).some(row => row.includes("#project · links: waf-regole")));
  } finally { setLanguage(original); }
});
