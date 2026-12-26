import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stdin, stdout } from "node:process";
import { Session, clearSessionSummaryCache, latestSessionId, listSessions } from "../src/core/session.js";
import { forkSession } from "../src/core/session-fork.js";
import { pinnedFirst } from "../src/core/session-order.js";
import { chatListRows } from "../src/tui/chat-sidebar.js";
import { chatPickerContent } from "../src/tui/chat-picker.js";
import { selectOption, type SelectOption } from "../src/tui/selector.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import { plainText } from "../src/tui/terminal-text.js";

const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);

function sessions(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), "talos-pinned-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [index, id] of ["prima", "seconda", "terza"].entries()) {
    Session.create(dir, id).append({ role: "user", content: [{ type: "text", text: "Richiesta " + id }] });
    for (const written = Date.now(); index < 2 && Date.now() <= written;);
  }
  return dir;
}

test("una chat fissata resta in alto dopo il riavvio senza cambiare data, nome o chat piu' recente", (t) => {
  const dir = sessions(t), before = listSessions(dir).find((item) => item.id === "prima")!;
  const chat = Session.load(dir, "prima");
  chat.setPinned(true);
  chat.setName("Con nome");
  clearSessionSummaryCache();
  const list = listSessions(dir);
  assert.deepEqual(list.map((item) => item.id), ["terza", "seconda", "prima"]);
  assert.deepEqual(pinnedFirst(list).map((item) => item.id), ["prima", "terza", "seconda"]);
  const after = list.find((item) => item.id === "prima")!;
  assert.deepEqual([after.pinned, after.name, after.updatedAt], [true, "Con nome", before.updatedAt]);
  assert.equal(latestSessionId(dir), "terza");
  const archived = Session.load(dir, "prima");
  archived.setArchived(true);
  assert.equal(Session.load(dir, "prima").pinned, true);
  archived.setArchived(false);
  archived.setPinned(false);
  assert.deepEqual(pinnedFirst(listSessions(dir)).map((item) => item.id), ["terza", "seconda", "prima"]);
});

test("la copia di una chat fissata non e' fissata", (t) => {
  const dir = sessions(t);
  Session.load(dir, "prima").setPinned(true);
  const copy = forkSession(dir, "prima");
  assert.equal(Session.load(dir, copy).pinned, false);
  assert.equal(Session.load(dir, "prima").pinned, true);
});

test("barra laterale e scelta delle chat segnano quelle fissate", () => {
  const chats = { open: [], saved: [{ id: "a", title: "Importante", updatedAt: 1, pinned: true }, { id: "b", title: "Normale", updatedAt: 2 }] };
  const rows = plainText(chatListRows({ view: "chats", ...chats }, 60, theme).join("\n"));
  assert.match(rows, /★ Importante/);
  assert.doesNotMatch(rows, /★ Normale/);
  assert.deepEqual(chatPickerContent(chats, 3).sections[1]!.choices.map((choice) => choice.label), ["★ Importante", "Normale"]);
});

test("Ctrl+F nell'elenco delle chat fissa quella selezionata", async (t) => {
  const overrides: [object, string, unknown][] = [[stdin, "isTTY", true], [stdout, "isTTY", true], [stdin, "setRawMode", () => stdin], [stdin, "resume", () => stdin], [stdout, "rows", 32], [stdout, "write", () => true]];
  const saved = overrides.map(([target, key]) => Object.getOwnPropertyDescriptor(target, key));
  for (const [target, key, value] of overrides) Object.defineProperty(target, key, { configurable: true, value });
  t.after(() => overrides.forEach(([target, key], i) => { if (saved[i]) Object.defineProperty(target, key, saved[i]!); else Reflect.deleteProperty(target, key); }));
  const options: SelectOption<string>[] = ["uno", "due"].map((value) => ({ key: value, value, label: value, detail: "" }));
  const pending = selectOption<string>({ title: "Chat", options, currentKey: "due", sessionList: true, fullHeight: true, filterable: true, theme, terminalColumns: () => 120,
    ctl: { pause() {}, resume() {}, write() {}, setOverlay() {} },
    sessionControls: { buttons: [], archive: () => undefined, pin: (option) => ({ label: "pin", detail: "", value: "pin:" + option.value }) } });
  stdin.emit("data", "\x06");
  assert.equal((await pending)?.value, "pin:due");
});
