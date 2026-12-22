import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { commandPurposes } from "../src/tui/command-purpose.js";
import { COMMAND_TRANSLATIONS } from "../src/tui/i18n-command-catalog.js";
import { setLanguage } from "../src/tui/i18n.js";
import { makeSink } from "../src/tui/repl.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { plainText } from "../src/tui/terminal-text.js";
import type { AgentEvent } from "../src/core/types.js";

setLanguage("it");
const first = (command: string): string => commandPurposes(command)[0] ?? "";

test("commands without a description say what they do instead of the program name", () => {
  assert.equal(first(`cd ~/app && rg -n 'seo-salva|altro' src/app/globals.css | head -5`), "Cerca “seo-salva” in globals.css");
  assert.equal(first("sed -n 10,40p src/tui/repl.ts"), "Legge repl.ts");
  assert.equal(first("sed -i 's/a/b/' src/a.ts"), "Modifica a.ts");
  assert.equal(first("docker logs --tail 50 api-1 2>&1 | tail"), "Legge i log di api-1");
  assert.equal(first("timeout 90 bun test ./test/i18n.test.ts 2>&1 | tail -4"), "Esegue i test di i18n.test.ts");
  assert.equal(first("npm run typecheck"), "Controlla i tipi");
  assert.equal(first("python3 - <<'EOF'\nimport os\nos.remove('x')\nEOF"), "Esegue uno script Python");
  assert.equal(first("ssh -o BatchMode=yes me@server1 'docker ps'"), "Su server1: controlla i container");
  assert.equal(first("Z=./target/zgx; $Z inspect"), "Esegue zgx");
});

test("changes come before reads and a wildcard never looks like a whole folder being deleted", () => {
  assert.equal(first("cat a.txt; rm -rf build"), "Elimina build");
  assert.equal(first("rm -f /tmp/Temp/shot*.png"), "Elimina dei file");
  assert.equal(first("cat note.md; git push origin main"), "Invia le modifiche al server git");
});

test("unfinished or odd commands never fail", () => {
  for (const command of ["", "true", "'", "$(", "cat <<EOF", "a | | b", "((((", "x\\", "for f in *; do", "&&&", ">"]) assert.ok(Array.isArray(commandPurposes(command)), command);
});

test("every command text keeps its placeholders in Spanish and German", () => {
  const placeholders = (text: string): string[] => [...text.matchAll(/\{\w+\}/g)].map(match => match[0]).sort();
  for (const [english, ...others] of COMMAND_TRANSLATIONS) for (const text of others) assert.deepEqual(placeholders(text), placeholders(english), english);
});

test("groups with nothing visible between them become one, visible text keeps them apart", () => {
  const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
  const review = new ReviewStore(); review.begin("test");
  const input = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onSubmit: async () => {}, onQuit: () => {}, verbosity: () => "low" });
  const p = input as unknown as { active: boolean; alternateScreen: boolean; paintedRows: readonly string[]; cols(): number; rows(): number;
    render(): void; paint(rows: readonly string[]): void };
  p.active = true; p.alternateScreen = true; p.cols = () => 110; p.rows = () => 40; p.paint = rows => { p.paintedRows = rows; };
  const sink = makeSink(theme, () => 110, process.cwd(), {}, input);
  const send = (event: AgentEvent): void => { review.record(event); sink(event); };
  let count = 0;
  const run = (command: string): void => {
    const id = "c" + count++;
    send({ type: "tool_call", call: { type: "tool_call", id, name: "bash", input: { command } } });
    send({ type: "tool_result", result: { type: "tool_result", callId: id, output: "ok" } });
  };
  const view = (): string => { p.render(); return p.paintedRows.map(plainText).join("\n"); };
  try {
    run("rg uno src/a.ts"); run("sed -n 1,5p src/b.ts");
    send({ type: "reasoning", delta: " " });
    run("docker ps"); run("sed -n 1,5p src/c.ts");
    assert.match(view(), /▸ 4 comandi · Cerca “uno” in a\.ts, Legge b\.ts, Controlla i container \+1/);
    assert.equal(view().match(/▸ \d+ comandi/g)?.length, 1);
    input.toggleFold();
    assert.match(view(), /▾ 4 comandi[\s\S]*docker ps/);
    input.toggleFold();
    assert.doesNotMatch(view(), /docker ps/);
    send({ type: "text", delta: "Ho trovato il punto." });
    run("ls src"); run("git status");
    assert.equal(view().match(/▸ \d+ comandi/g)?.length, 2);
    assert.match(view(), /4 comandi[\s\S]*Ho trovato il punto\.[\s\S]*2 comandi/);
  } finally { input.setStatus(null); p.active = false; }
});
