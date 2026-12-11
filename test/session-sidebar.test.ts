import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionSidebarRows, todoMarker, type SessionSidebarData } from "../src/tui/session-sidebar.js";
import { SessionSidebarSource, displayLocation, mcpSidebarState } from "../src/tui/session-sidebar-source.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import type { TuiTheme } from "../src/tui/branding.js";

const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
const data: SessionSidebarData = {
  title: "Colonna in stile OpenCode",
  context: { tokens: 48213, percent: 24 },
  cost: 1.5,
  mcp: [{ name: "github", state: "connected" }, { name: "linear", state: "failed" }, { name: "figma", state: "auth" }],
  groups: [{ title: "Lavoro", tasks: [
    { id: "T1", title: "Analisi", status: "completed" },
    { id: "T2", title: "Colonna", status: "running" },
    { id: "T3", title: "Test", status: "pending" },
  ] }],
  location: "~/progetti/gobid/gobid-talos:develop",
};

test("la colonna ha titolo, Contesto, MCP, Attivita' e il piede cartella:ramo in basso", () => {
  const rows = sessionSidebarRows(data, 40, theme, { height: 30 });
  const text = rows.map(row => plainText(row).trimEnd());
  assert.equal(rows.length, 30);
  assert.ok(rows.every(row => terminalWidth(row) <= 40));
  assert.equal(text[0], "  Colonna in stile OpenCode");
  for (const expected of ["  Contesto", "  48,213 token", "  24% usato", "  $1.50 spesi"]) assert.ok(text.includes(expected), expected);
  assert.ok(text.some(row => /^  ▼ MCP$/.test(row)));
  assert.ok(text.some(row => /^  • github\s+Collegato$/.test(row)));
  assert.ok(text.some(row => /^  • linear\s+Errore$/.test(row)));
  assert.ok(text.includes("  [✓] Analisi") && text.includes("  [•] Colonna") && text.includes("  [ ] Test"));
  assert.equal(text.at(-2), "  ~/progetti/gobid/gobid-talos:develop");
  assert.equal(text.at(-1), "", "margine sotto il piede");
  assert.ok(rows.some(row => row.includes("talos-sidebar:toggle:mcp")) && rows.some(row => row.includes("talos-sidebar:toggle:todo")));
});

test("le sezioni compresse mostrano il riepilogo come OpenCode", () => {
  const text = sessionSidebarRows(data, 40, theme, { closed: new Set(["mcp", "todo"]) }).map(row => plainText(row).trimEnd());
  assert.ok(text.includes("  ▶ MCP (1 attivi, 1 con errore)"));
  assert.ok(text.includes("  ▶ Attività (2 da fare)"));
  assert.ok(!text.some(row => row.includes("github") || row.includes("Analisi")));
  assert.equal(todoMarker("failed"), "[!]");
});

test("la fonte dati legge stati MCP, posizione e cambia sezione con un clic", async () => {
  assert.equal(displayLocation("/home/u/app", "main", "/home/u"), "~/app:main");
  assert.equal(displayLocation("/srv/app", null, "/home/u"), "/srv/app");
  const runtime = { configurations: () => ({ a: {}, b: { enabled: false }, c: {}, d: {} }), connected: (name: string) => name === "a",
    errors: new Map([["c", "boom"]]), authRequired: new Map([["d", "x"]]) };
  assert.deepEqual(["a", "b", "c", "d"].map(name => mcpSidebarState(runtime, name, name !== "b")), ["connected", "disabled", "failed", "auth"]);
  let refreshed = 0;
  let started = false;
  const source = new SessionSidebarSource({ title: () => "S", started: () => started, cwd: () => "/srv/app", branch: async () => "develop",
    context: () => ({ tokens: 100, window: 1000 }), cost: () => 0, mcp: () => [runtime], groups: () => [], refresh: () => { refreshed++; } });
  assert.equal(source.data().location, "/srv/app");
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(refreshed, 1);
  assert.equal(source.data().location, "/srv/app:develop");
  assert.deepEqual(source.data().context, { tokens: 100, percent: 10 });
  assert.equal(source.rows(40, 10, theme), null, "chat nuova e vuota: niente colonna anche con MCP e contesto");
  started = true;
  assert.equal(source.toggle("mcp"), true);
  assert.ok(source.rows(40, 10, theme)!.some(row => plainText(row).includes("▶ MCP")));
  assert.equal(source.toggle("altro"), false);
  const empty = new SessionSidebarSource({ title: () => null, started: () => true, cwd: () => "/x", branch: async () => null, context: () => undefined,
    cost: () => 0, mcp: () => [], groups: () => [], refresh: () => {} });
  assert.equal(empty.rows(40, 10, theme), null, "senza contenuti la colonna non occupa spazio");
});

test("nella TUI il clic sull'intestazione MCP comprime la sezione", () => {
  const closed = new Set<string>();
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    taskSidebar: (w, h) => sessionSidebarRows(data, w, theme, { height: h, closed: closed as Set<"mcp" | "todo"> }),
    onSidebarToggle: section => { closed.has(section) ? closed.delete(section) : closed.add(section); return true; },
    onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; paint(rows: readonly string[]): void;
    linkButtons: { href: string }[]; activateLink?(link: { href: string }): void };
  p.active = true; p.cols = () => 170; p.rows = () => 36; p.paint = rows => { p.paintedRows = rows; };
  input.refresh();
  const painted = p.paintedRows.map(row => plainText(row)).join("\n");
  assert.match(painted, /▼ MCP/);
  assert.match(painted, /gobid-talos:develop/);
  const last = p.paintedRows.findLastIndex(row => plainText(row).includes("gobid-talos:develop"));
  assert.ok(last >= p.paintedRows.length - 3, "il piede sta in fondo alla colonna");
});

test("una riga di chat con ▶ non sposta la colonna: ▶ occupa una cella come nel terminale", async () => {
  const { terminalWidth: width } = await import("../src/tui/terminal-text.js");
  assert.equal(width("▶"), 1);
  assert.equal(width("▶\ufe0f"), 2);
  assert.equal(width("😀"), 2);
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    taskSidebar: (w, h) => sessionSidebarRows(data, w, theme, { height: h }), onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; paint(rows: readonly string[]): void };
  p.active = true; p.cols = () => 170; p.rows = () => 30; p.paint = rows => { p.paintedRows = rows; };
  input.write("Se una sezione ha piu' di 2 voci diventa ▶ Attività (2 da fare)\n");
  const separators = p.paintedRows.map(row => [...plainText(row)].indexOf("│")).filter(at => at >= 0);
  assert.ok(separators.length > 5);
  assert.equal(new Set(separators).size, 1, "il separatore della colonna sta nella stessa colonna su ogni riga");
});

test("la colonna parte da una colonna assoluta del terminale: emoji misurati diversamente non la spostano", () => {
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    taskSidebar: (w, h) => sessionSidebarRows(data, w, theme, { height: h }), onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; paint(rows: readonly string[]): void };
  p.active = true; p.cols = () => 170; p.rows = () => 30; p.paint = rows => { p.paintedRows = rows; };
  input.write("sequenze ZWJ (▶️ 👨‍💻) e bandiere 🇮🇹\n");
  const chatW = input.conversationWidth();
  const rows = p.paintedRows.filter(row => row.includes("│"));
  assert.ok(rows.length > 5);
  assert.ok(rows.every(row => row.includes(`\x1b[${chatW + 1}G\x1b[90m│`)), "ogni riga riposiziona il cursore prima del separatore");
  assert.ok(rows.some(row => plainText(row).includes("👨‍💻")));
});
