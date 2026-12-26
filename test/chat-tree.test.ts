import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TalosUiConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import type { Message } from "../src/core/types.js";
import { makeTheme } from "../src/tui/branding.js";
import { chatPoint, treeRows, type ChatPoint, type TreeFilter } from "../src/tui/chat-tree.js";
import { plainText } from "../src/tui/terminal-text.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import type { Harness } from "../src/core/bootstrap.js";
import type { InputControl } from "../src/tui/repl.js";
import type { TerminalScreen } from "../src/tui/terminal-screen.js";
import { showChatTree } from "../src/tui/tree-command.js";
import { TreeScreen } from "../src/tui/tree-screen.js";

const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
const say = (role: Message["role"], text: string): Message => ({ role, content: [{ type: "text", text }] });

function chat() {
  const dir = mkdtempSync(join(tmpdir(), "chat-tree-")), session = Session.create(dir, "albero"), id = (message: Message) => session.append(message).id;
  const first = id(say("user", "prima richiesta")), answer = id(say("assistant", "prima risposta"));
  const left = id(say("user", "ramo uno")); id({ role: "assistant", content: [{ type: "tool_call", id: "c", name: "bash", input: {} }] }); id({ role: "tool", content: [{ type: "tool_result", callId: "c", output: "ok", isError: false }] });
  const leftEnd = id(say("user", "ancora uno"));
  session.checkout(answer);
  const right = id(say("user", "ramo due")), end = id(say("assistant", "fine due"));
  return { dir, session, first, answer, left, leftEnd, right, end };
}
const rowsOf = (session: Session, filter: TreeFilter, folded: readonly string[] = []) => treeRows(session.tree().map(chatPoint), { head: session.head, filter, folded: new Set(folded), label: id => session.label(id) });
const view = (rows: ReturnType<typeof rowsOf>) => rows.map(row => " ".repeat(row.depth) + row.point.preview + (row.here ? " <" : "") + (row.hidden ? " +" + row.hidden : ""));

test("only branches are indented, filters keep the shape and the current point stays marked", () => {
  const h = chat();
  assert.deepEqual(view(rowsOf(h.session, "requests")), ["prima richiesta", " ramo uno", " ancora uno", " ramo due <"]);
  assert.deepEqual(view(rowsOf(h.session, "answers")), ["prima richiesta", "prima risposta", " ramo uno", " ancora uno", " ramo due", " fine due <"]);
  assert.deepEqual(view(rowsOf(h.session, "all")), ["prima richiesta", "prima risposta", " ramo uno", " bash", " ok", " ancora uno", " ramo due", " fine due <"]);
  assert.deepEqual(view(rowsOf(h.session, "requests", [h.left])), ["prima richiesta", " ramo uno +1", " ramo due <"]);
  assert.deepEqual(view(rowsOf(h.session, "requests", [h.first])), ["prima richiesta +3"]);
  rmSync(h.dir, { recursive: true, force: true });
});

test("labels are saved with the chat without touching its name or position", () => {
  const h = chat();
  h.session.setName("Nome"); h.session.setLabel(h.answer, " buona\nbase "); h.session.setLabel("manca", "x");
  const again = Session.load(h.dir, "albero");
  assert.equal(again.label(h.answer), "buona base"); assert.equal(again.name, "Nome"); assert.equal(again.head, h.end);
  assert.deepEqual(view(rowsOf(again, "labels")), ["prima risposta <"]);
  again.setLabel(h.answer, ""); assert.equal(Session.load(h.dir, "albero").label(h.answer), "");
  rmSync(h.dir, { recursive: true, force: true });
});

test("thousands of points are drawn without recursion", () => {
  const points = Array.from({ length: 20_000 }, (_, index): ChatPoint => ({ id: String(index), parentId: index ? String(index - 1) : null, ts: index, kind: index % 2 ? "answer" : "request", preview: "p" + index }));
  const rows = treeRows(points, { head: "19999", filter: "requests", folded: new Set(), label: () => "" });
  assert.equal(rows.length, 10_000); assert.equal(rows.at(-1)!.here, true);
});

test("the screen moves, folds, filters, labels and returns the chosen point", () => {
  const h = chat(), chosen: (ChatPoint | null)[] = [];
  const screen = new TreeScreen({ points: h.session.tree().map(chatPoint), head: h.session.head, theme: () => theme, label: id => h.session.label(id), setLabel: (id, text) => h.session.setLabel(id, text), done: point => chosen.push(point) });
  const press = (...keys: string[]) => keys.map(key => screen.key(key.length === 1 ? key : "", { name: key })).at(-1), text = () => screen.render(110, 14).map(plainText).join("\n");
  assert.match(text(), /ramo due .*(?:sei qui|you are here)/);
  press("up", "up", "left"); assert.doesNotMatch(text(), /ancora uno/); assert.match(text(), /▸ › ramo uno .*\+1/);
  press("right"); assert.match(text(), /ancora uno/);
  press("l"); for (const char of "fq") press(char); press("return"); assert.match(text(), /\[fq\] ramo uno/);
  press("f"); assert.match(text(), /prima risposta/); press("f", "f"); assert.doesNotMatch(text(), /ramo due/);
  assert.equal(press("return"), "close"); screen.dispose();
  assert.deepEqual(chosen.map(point => point?.id), [h.left]);
  rmSync(h.dir, { recursive: true, force: true });
});

test("choosing a request goes back before it and hands its text over instead of writing in the box too early", async () => {
  const h = chat(), filled: string[] = [];
  const harness = { session: h.session, config: { model: "" }, providers: { resolve: () => undefined }, deps: () => ({ session: h.session, config: {} }) } as unknown as Harness;
  const run = (...keys: string[]) => {
    const ctl = { dismissScreen: (screen: TerminalScreen) => screen.dispose?.(), fillPromptBox: (text: string) => filled.push(text), setStatus: () => {},
      showScreen: (screen: TerminalScreen) => { for (const name of keys) if (screen.key(name.length === 1 ? name : "", { name }) === "close") screen.dispose?.(); } } as unknown as InputControl;
    return showChatTree(harness, { ctl, theme, terminalColumns: () => 100, signal: new AbortController().signal });
  };
  assert.equal(await run("escape"), undefined); assert.equal(h.session.head, h.end);
  assert.equal(await run("f", "end", "return"), undefined); assert.equal(h.session.head, h.end);
  assert.deepEqual(await run("home", "down", "return"), { prompt: "ramo uno" }); assert.equal(h.session.head, h.answer);
  assert.deepEqual(filled, []); assert.deepEqual(await run("home", "return"), { prompt: "prima richiesta" }); assert.equal(h.session.head, null);
  rmSync(h.dir, { recursive: true, force: true });
});
