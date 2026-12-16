import { test } from "node:test";
import assert from "node:assert/strict";
import { sessionSidebarRows, todoMarker, type SessionSidebarData } from "../src/tui/session-sidebar.js";
import { SessionSidebarSource, displayLocation, mcpSidebarState } from "../src/tui/session-sidebar-source.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { TALOS_WORDMARK, TALOS_WORDMARK_WIDTH } from "../src/tui/talos-wordmark.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import type { TuiTheme } from "../src/tui/branding.js";

const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
const data: SessionSidebarData = {
  title: "Colonna in stile OpenCode",
  context: { tokens: 48213, percent: 24, archived: 154400 },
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
  const contextAt = text.findIndex(row => /^  Contesto\s+24%$/.test(row));
  assert.ok(contextAt > 0);
  assert.match(text[contextAt + 1]!, /^  ━{9}─{28}$/);
  assert.match(text[contextAt + 2]!, /^  Attivo\s+48,213 token$/);
  assert.match(text[contextAt + 3]!, /^  Archiviato\s+154,400 token$/);
  assert.equal(text[contextAt + 4], "  $1.50 spesi");
  const noArchive = sessionSidebarRows({ ...data, context: { tokens: 48213, percent: 24 } }, 40, theme).map(row => plainText(row).trimEnd());
  assert.ok(!noArchive.some(row => row.includes("Archiviato")), "senza archivio la riga non compare");
  assert.ok(text.some(row => /^  ▼ MCP\s+1\/3$/.test(row)));
  assert.ok(text.includes("  ● github"), "un server collegato non ripete lo stato");
  assert.ok(text.some(row => /^  ● linear\s+Errore$/.test(row)));
  assert.ok(text.some(row => /^  ● figma\s+Accesso richiesto$/.test(row)));
  assert.ok(text.some(row => /^  ▼ Attività\s+1\/3$/.test(row)));
  assert.ok(text.includes("  ✓ Analisi") && text.includes("  ● Colonna") && text.includes("  ○ Test"));
  const narrow = sessionSidebarRows(data, 22, theme).map(row => plainText(row).trimEnd());
  assert.ok(narrow.some(row => /^  Attivo\s+48,213 token$/.test(row)) && narrow.some(row => /^  Archiviato\s+154,400$/.test(row)), "se l'unita' non ci sta resta solo il numero");
  assert.ok(sessionSidebarRows(data, 22, theme).every(row => terminalWidth(row) <= 22));
  const full = sessionSidebarRows({ ...data, context: { tokens: 990000, percent: 99 } }, 40, theme).map(row => plainText(row).trimEnd());
  assert.ok(full.some(row => /^  ━{37}$/.test(row)));
  const unknown = sessionSidebarRows({ ...data, context: { tokens: 5 } }, 40, theme).map(row => plainText(row).trimEnd());
  assert.ok(unknown.includes("  Contesto") && !unknown.some(row => row.includes("━")), "senza finestra nota niente barra");
  assert.equal(text.at(-2), "  ~/progetti/gobid/gobid-talos:develop");
  assert.equal(text.at(-1), "", "margine sotto il piede");
  assert.ok(rows.some(row => row.includes("talos-sidebar:toggle:mcp")) && rows.some(row => row.includes("talos-sidebar:toggle:todo")));
});

test("le sezioni compresse mostrano il riepilogo come OpenCode", () => {
  const text = sessionSidebarRows(data, 40, theme, { closed: new Set(["mcp", "todo"]) }).map(row => plainText(row).trimEnd());
  assert.ok(text.includes("  ▶ MCP (1 attivi, 1 con errore)"));
  assert.ok(text.includes("  ▶ Attività (2 da fare)"));
  assert.ok(!text.some(row => row.includes("github") || row.includes("Analisi")));
  assert.equal(todoMarker("failed"), "✕");
});

test("la fonte dati legge stati MCP, posizione e cambia sezione con un clic", async () => {
  assert.equal(displayLocation("/home/u/app", "main", "/home/u"), "~/app:main");
  assert.equal(displayLocation("/srv/app", null, "/home/u"), "/srv/app");
  const runtime = { configurations: () => ({ a: {}, b: { enabled: false }, c: {}, d: {} }), connected: (name: string) => name === "a",
    errors: new Map([["c", "boom"]]), authRequired: new Map([["d", "x"]]) };
  assert.deepEqual(["a", "b", "c", "d"].map(name => mcpSidebarState(runtime, name, name !== "b")), ["connected", "disabled", "failed", "auth"]);
  let refreshed = 0;
  let started = false;
  const archived: { tokens: number }[] = [];
  const source = new SessionSidebarSource({ title: () => "S", started: () => started, cwd: () => "/srv/app", branch: async () => "develop",
    context: () => ({ tokens: 100, window: 1000, archived }), cost: () => 0, mcp: () => [runtime], groups: () => [], refresh: () => { refreshed++; } });
  assert.equal(source.data().location, "/srv/app");
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(refreshed, 1);
  assert.equal(source.data().location, "/srv/app:develop");
  assert.deepEqual(source.data().context, { tokens: 100, window: 1000, percent: 10 });
  archived.push({ tokens: 700 }, { tokens: 300.4 });
  const later = new SessionSidebarSource({ title: () => "S", started: () => true, cwd: () => "/srv/app", branch: async () => null,
    context: () => ({ tokens: 100, window: 1000, archived }), cost: () => 0, mcp: () => [], groups: () => [], refresh: () => {} });
  assert.deepEqual(later.data().context, { tokens: 100, window: 1000, percent: 10, archived: 1000 });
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
  assert.equal(width("\u{1F600}"), 2);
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
  input.write("sequenze ZWJ (▶\u{FE0F} \u{1F468}\u{200D}\u{1F4BB}) e bandiere \u{1F1EE}\u{1F1F9}\n");
  const chatW = input.conversationWidth();
  const rows = p.paintedRows.filter(row => row.includes("│"));
  assert.ok(rows.length > 5);
  assert.ok(rows.every(row => row.includes(`\x1b[${chatW + 1}G\x1b[90m│`)), "ogni riga riposiziona il cursore prima del separatore");
  assert.ok(rows.some(row => plainText(row).includes("\u{1F468}\u{200D}\u{1F4BB}")));
});

test("con la colonna visibile marchio, progetto e permessi passano in cima alla colonna; senza colonna restano in alto", () => {
  const branded = { ...data, brand: { project: "gobid-talos", permissions: "bypassPermissions" } };
  const wide = sessionSidebarRows(branded, 40, theme, { height: 20 }).map(row => plainText(row).trimEnd());
  assert.deepEqual(wide.slice(0, 4), TALOS_WORDMARK.map(line => "  " + line.trimEnd()), "la scritta talos a blocchi apre la colonna");
  assert.ok(!wide.some(row => row.includes("GOBIDGROUP TALOS")), "la scritta a blocchi sostituisce il testo");
  assert.equal(wide[4], "");
  assert.match(wide[5]!, /^  gobid-talos\s+Bypass permessi$/);
  assert.equal(wide[7], "  Colonna in stile OpenCode");
  assert.ok(TALOS_WORDMARK.every(line => terminalWidth(line) === TALOS_WORDMARK_WIDTH && /^[▀▄█ ]+$/.test(line)));
  const narrow = sessionSidebarRows(branded, 20, theme, { height: 40 }).map(row => plainText(row).trimEnd());
  assert.ok(narrow[0]!.startsWith("  GOBIDGROUP TALOS"), "in una colonna stretta resta la scritta");
  assert.ok(sessionSidebarRows(branded, 36, theme).some(row => row.includes("talos-tasks:open") && plainText(row).includes("Colonna in stile")),
    "il titolo della sessione apre le attivita'");
  for (const [cols, sidebar] of [[170, true], [120, false]] as const) {
    const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
      headerLines: () => ["  HEADER-IN-ALTO"], taskSidebar: (w, h) => sessionSidebarRows(branded, w, theme, { height: h }),
      onSubmit: async () => {}, onQuit() {} });
    const p = input as unknown as { active: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; paint(rows: readonly string[]): void };
    p.active = true; p.cols = () => cols; p.rows = () => 36; p.paint = rows => { p.paintedRows = rows; };
    input.refresh();
    const painted = p.paintedRows.map(row => plainText(row));
    assert.equal(painted.some(row => row.includes("HEADER-IN-ALTO")), !sidebar, `${cols} colonne`);
    if (sidebar) {
      assert.ok(TALOS_WORDMARK.every((line, row) => painted[row]!.includes(line.trimEnd())), "la colonna parte con la scritta a blocchi");
      assert.ok(painted.some(row => /│\s+gobid-talos\s+Bypass permessi/.test(row)));
    }
  }
});

test("a finished todo list shows as completed instead of 0 remaining", () => {
  const groups = [{ title: "L", tasks: ["a", "b", "c"].map(id => ({ id, title: id, status: "completed" })) }] as never;
  const text = sessionSidebarRows({ title: "s", mcp: [], groups }, 40, theme, { closed: new Set(["todo"]) }).map(row => plainText(row).trim());
  assert.ok(text.some(row => /^▶ (Attività \(completata\)|To do \(completed\))$/.test(row)), text.join("\n"));
  assert.ok(!text.some(row => /0 (da fare|remaining)/.test(row)));
});

test("la colonna piu' alta dello schermo finisce con una riga vuota, cosi' il cielo non ripete il piede cartella:ramo", () => {
  const long: SessionSidebarData = { ...data, groups: [{ title: "Lavoro", tasks: Array.from({ length: 40 }, (_, i) => ({ id: `T${i}`, title: `Passo ${i}`, status: "pending" })) }] };
  for (const height of [10, 30, 80]) {
    const rows = sessionSidebarRows(long, 40, theme, { height }).map(row => plainText(row).trim());
    assert.equal(rows.at(-1), "");
    assert.equal(rows.filter(row => row === data.location).length, 1);
  }
});
