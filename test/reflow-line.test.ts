import { test } from "node:test";
import assert from "node:assert/strict";
import { reflowStyledLine } from "../src/tui/reflow-line.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { activityRows, type ActivityGroup } from "../src/tui/activity-screen.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import type { TuiTheme } from "../src/tui/branding.js";

const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;

test("reflowStyledLine va a capo tra le parole e rientra sotto il punto elenco", () => {
  const rows = reflowStyledLine("• \x1b[1mcomputer_batch\x1b[0m: i passaggi type accettano vault_secret oppure vault_text", 30);
  const text = rows.map(row => plainText(row));
  assert.ok(rows.every(row => terminalWidth(row) <= 30));
  assert.equal(text.join(" ").replace(/\s+/g, " "), "• computer_batch: i passaggi type accettano vault_secret oppure vault_text");
  assert.ok(text.slice(1).every(row => row.startsWith("  ") && !row.startsWith("   ")), "le righe seguenti rientrano sotto il testo");
  assert.ok(text.every(row => !/\S$/.test(row) || !/^\s*$/.test(row)));
  assert.ok(!text.some(row => /\w-$/.test(row)), "nessuna parola spezzata");
  assert.match(rows[0]!, /\x1b\[1mcomputer_batch/);
});

test("una parola piu' lunga della riga si spezza, una riga corta resta uguale", () => {
  assert.deepEqual(reflowStyledLine("breve", 20), ["breve"]);
  const rows = reflowStyledLine("x".repeat(50), 20);
  assert.equal(plainText(rows.join("")), "x".repeat(50));
  assert.ok(rows.every(row => terminalWidth(row) <= 20));
});

test("quando compare la colonna delle attivita' il testo gia' scritto va a capo invece di essere troncato", () => {
  let groups: readonly ActivityGroup[] = [];
  const width = 160;
  const input = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    taskSidebar: w => groups.length ? activityRows(groups, w, theme) : [], onSubmit: async () => {}, onQuit() {} });
  const p = input as unknown as { active: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; paint(rows: readonly string[]): void };
  p.active = true; p.cols = () => width; p.rows = () => 40; p.paint = rows => { p.paintedRows = rows; };
  input.write("● Bash  npm test\n");
  input.registerToolRegion(0, 1, "call-1");
  const sentence = "Ho aggiunto la parte che mancava: ora il computer use scrive i valori del vault anche nei passaggi type, senza target. FINE-FRASE";
  input.write(sentence + "\n");
  groups = [{ title: "Lavoro", tasks: [{ id: "T1", title: "Task", status: "running" }] }];
  input.refresh();
  assert.ok(input.conversationWidth() < width);
  const chat = p.paintedRows.map(row => plainText(row).split("│")[0]!).join("\n");
  assert.match(chat, /FINE-FRASE/);
  assert.doesNotMatch(chat, /…/);
});

test("una tabella disegnata piu' larga resta una tabella quando la riga si stringe", async () => {
  const { renderTable } = await import("../src/tui/markdown-table.js");
  const rows = [["Apertura", "Richiesta in italiano, Talos legge cli.js, pannello Permesso richiesto, modifica approvata, node --test con 2 test verdi"],
    ["Vault", "Talos chiede il token: campo 1/2 per il nome e 2/2 per il valore. Lo script deploy.sh stampa il token e in chat compare Bearer <vault:redacted>"]];
  const lines = renderTable(["Video", "Cosa si vede"], ["---", "---"], rows, 150, theme);
  const narrow = lines.flatMap(line => reflowStyledLine(line, 90)).map(line => plainText(line));
  assert.ok(narrow.every(line => terminalWidth(line) <= 90));
  const rules = narrow.filter(line => line.includes("─"));
  assert.equal(rules.length, 2, "ogni separatore resta una sola riga");
  assert.ok(rules.every(line => /^─+ {3}─+$/.test(line)));
  const start = narrow[0]!.indexOf("Cosa si vede");
  const body = narrow.filter(line => !line.includes("─")).slice(1);
  for (const line of body) assert.equal(line.search(/\S/) === 0 ? line.indexOf("   ") + line.slice(line.indexOf("   ")).search(/\S/) : line.search(/\S/), start, line);
  assert.match(narrow.join("\n"), /Bearer\s+<vault:redacted>/);
  assert.deepEqual(reflowStyledLine("testo   " + " ".repeat(20), 10), ["testo"]);
});
