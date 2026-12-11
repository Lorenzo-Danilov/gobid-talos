import { test } from "node:test";
import assert from "node:assert/strict";
import { BottomInput } from "../src/tui/bottom-input.js";
import { plainText } from "../src/tui/terminal-text.js";
import { MiddlewareRegistry } from "../src/extensions/middleware.js";
import { ModAutocomplete, tokenAt } from "../src/tui/mod-autocomplete.js";
import { PromptChangeFeed, type PromptChange } from "../src/tui/mod-prompt-change.js";
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

function fixture(registry: MiddlewareRegistry, life: AbortSignal) {
  const submitted: string[] = [], changes = new PromptChangeFeed(registry, life);
  let ui: BottomInput | undefined;
  const autocomplete = new ModAutocomplete({ registry, lifetime: life, changed: () => ui?.refresh() });
  ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    modCompletions: (buffer, cursor) => autocomplete.suggestions(buffer, cursor), onPromptChange: changes.push,
    queueStyle: { heading: s => s, muted: s => s, selected: s => s },
    onSubmit: async line => { submitted.push(line); }, onQuit() {} });
  const p = ui as unknown as { active: boolean; alternateScreen: boolean; buffer: string; paintedRows: readonly string[];
    cols(): number; rows(): number; paint(rows: readonly string[], w: number, h: number): void; feed(s: string, flush?: boolean): void;
    history: string[]; historyPrev(): void };
  p.active = true; p.alternateScreen = true; p.cols = () => 80; p.rows = () => 24;
  p.paint = rows => { p.paintedRows = rows; };
  return { ui, p, submitted };
}

test("tokenAt finds the word being typed", () => {
  assert.deepEqual(tokenAt("fix #12", 7), { token: "#12", start: 4 });
  assert.equal(tokenAt("fix ", 4), undefined);
});

test("prompt.autocomplete rows join the composer and Tab writes over the token", async t => {
  const registry = new MiddlewareRegistry(), life = new AbortController(); t.after(() => life.abort());
  const seen: unknown[] = [];
  registry.register("prompt.autocomplete", e => { seen.push(e); return String(e.token).startsWith("#") ? { suggestions: [{ text: "#123", description: "Fix login" }] } : { suggestions: [] }; },
    { plugin: "issues", signal: life.signal });
  const f = fixture(registry, life.signal);
  try {
    f.p.feed("close #1"); await tick();
    assert.match(f.p.paintedRows.map(plainText).join("\n"), /›\s+#123\s+Fix login/);
    assert.deepEqual(seen.at(-1), { text: "close #1", cursor: 8, token: "#1", start: 6 });
    f.p.feed("\t");
    assert.equal(f.p.buffer, "close #123"); assert.deepEqual(f.submitted, []);
    f.p.feed(" now"); await tick(); f.p.feed("\r"); await tick();
    assert.deepEqual(f.submitted, ["close #123 now"]);
  } finally { f.ui.setStatus(null); f.p.active = false; }
});

test("prompt.change reports history recall, clear and plugin fills, not typing", async t => {
  const registry = new MiddlewareRegistry(), life = new AbortController(); t.after(() => life.abort());
  const seen: PromptChange[] = [];
  registry.register("prompt.change", (e, next) => { seen.push(e as unknown as PromptChange); return next(e); }, { plugin: "watch", signal: life.signal });
  const f = fixture(registry, life.signal);
  try {
    f.p.history.push("older prompt");
    f.p.feed("abc"); await tick();
    assert.deepEqual(seen, []);
    f.p.historyPrev(); await tick();
    f.ui.fillPromptBox("from plugin", "replace", { kind: "plugin", name: "filler" }); await tick();
    assert.deepEqual(seen.map(e => [e.text, e.origin]), [["older prompt", { kind: "history" }], ["from plugin", { kind: "plugin", name: "filler" }]]);
  } finally { f.ui.setStatus(null); f.p.active = false; }
});

test("the composer reports busy, waiting and idle states and a Stop with its source", async t => {
  const states: unknown[] = [], stops: unknown[] = [];
  let release!: () => void;
  const ui = new BottomInput({ promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null,
    onState: state => states.push(state), onStop: event => stops.push(event),
    onSubmit: (_line, signal) => new Promise<void>(resolve => { release = resolve; signal?.addEventListener("abort", () => resolve(), { once: true }); }), onQuit() {} });
  const p = ui as unknown as { active: boolean; alternateScreen: boolean; cols(): number; rows(): number; paint(): void; feed(s: string): void };
  p.active = true; p.alternateScreen = true; p.cols = () => 80; p.rows = () => 24; p.paint = () => {};
  t.after(() => { ui.setStatus(null); p.active = false; });
  p.feed("go"); p.feed("\r"); await tick();
  const asked = ui.promptInput("Allow?"); await tick();
  p.feed("\x1b"); await asked.catch(() => null); await tick();
  assert.equal(ui.stopTurn("session"), true); await tick();
  assert.equal(ui.stopTurn("session"), false);
  void release;
  assert.deepEqual(states.slice(0, 3), [{ status: "busy" }, { status: "waiting", waitingFor: "permission prompt" }, { status: "busy" }]);
  assert.deepEqual(states.at(-1), { status: "idle" });
  assert.deepEqual(stops, [{ isTurnRunning: true, source: "session", via: "terminal" }]);
});
