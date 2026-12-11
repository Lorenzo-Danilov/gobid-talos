import { test } from "node:test";
import assert from "node:assert/strict";
import { createModUiBasics } from "../src/plugins/mod-ui-basics.js";
import type { ExtensionUi } from "../src/extensions/types.js";

function fakeUi(answers: { input?: string | null; select?: string | null } = {}) {
  const notes: string[] = [], statuses: [string, string][] = [], asked: { title: string; items?: readonly string[] }[] = [];
  const ui: ExtensionUi = {
    confirm: async () => true,
    select: async <T,>(title: string, items: readonly { label: string; value: T }[]) => { asked.push({ title, items: items.map(item => item.label) }); return (answers.select ?? null) as T | null; },
    input: async title => { asked.push({ title }); return answers.input ?? null; },
    notify: message => { notes.push(message); },
    setStatus: (id, text) => { statuses.push([id, text]); },
    setWidget: () => {},
  };
  return { ui, notes, statuses, asked };
}

test("ui.status takes a plain string like Claude Code and clears with undefined", () => {
  const fake = fakeUi(), basics = createModUiBasics("demo", fake.ui, new AbortController().signal);
  basics.status("3 tool calls"); basics.status(undefined);
  assert.deepEqual(fake.statuses, [["demo", "3 tool calls"], ["demo", ""]]);
});

test("ui.toast and ui.log show text, skip an empty toast and reject unknown options", () => {
  const fake = fakeUi(), basics = createModUiBasics("demo", fake.ui, new AbortController().signal);
  basics.toast("Saved", { timeoutMs: 2000, priority: "low" }); basics.toast(undefined); basics.log("Indexed 12 files");
  assert.deepEqual(fake.notes, ["Saved", "Indexed 12 files"]);
  assert.throws(() => basics.toast("x", { colour: "red" }), /ui\.toast/);
});

test("ui.ask asks free text or offers choices and always resolves to a string", async () => {
  const free = fakeUi({ input: "yes" }), choice = fakeUi({ select: "Deploy" }), dismissed = fakeUi();
  assert.equal(await createModUiBasics("demo", free.ui, new AbortController().signal).ask("Continue?"), "yes");
  assert.equal(await createModUiBasics("demo", choice.ui, new AbortController().signal).ask("Next step?", { options: ["Deploy", "Wait"], header: "Release" }), "Deploy");
  assert.deepEqual(choice.asked, [{ title: "Release: Next step?", items: ["Deploy", "Wait"] }]);
  assert.equal(await createModUiBasics("demo", dismissed.ui, new AbortController().signal).ask("Pick", ["a", "b"]), "");
  await assert.rejects(createModUiBasics("demo", free.ui, new AbortController().signal).ask("Pick", { options: ["a"], multiSelect: true }), /multiSelect/);
});

test("ui.notify sends now or later and cancelNotify stops a pending one", async () => {
  const fake = fakeUi(), basics = createModUiBasics("demo", fake.ui, new AbortController().signal);
  assert.deepEqual(await basics.notify("Build done", { title: "CI" }), { isSent: true, channel: "client" });
  const later = basics.notify("Later", { key: "remind", delayMs: 20 });
  assert.deepEqual(await basics.cancelNotify("remind"), { isSent: false });
  assert.deepEqual(await later, { isSent: false, reason: "refused" });
  assert.deepEqual(await basics.notify("Soon", { key: "soon", delayMs: 5 }), { isSent: true, channel: "client" });
  assert.deepEqual(await basics.cancelNotify("soon"), { isSent: true });
  assert.deepEqual(fake.notes, ["CI: Build done", "Soon"]);
});

test("pending notifications end when the mod unloads", async () => {
  const fake = fakeUi(), lifetime = new AbortController(), basics = createModUiBasics("demo", fake.ui, lifetime.signal);
  const later = basics.notify("Never", { delayMs: 10000 });
  lifetime.abort();
  assert.deepEqual(await later, { isSent: false, reason: "refused" });
  assert.deepEqual(fake.notes, []);
});

test("ui.copy writes the clipboard on the terminal and reports why it could not", async () => {
  const copied: string[] = [];
  const ok = createModUiBasics("demo", fakeUi().ui, new AbortController().signal, "terminal", async text => { copied.push(text); return true; });
  assert.deepEqual(await ok.copy({ text: "npm test" }), { isCopied: true });
  assert.deepEqual(await ok.copy({ text: "x", surface: "desktop" }), { isCopied: false, reason: "no-surface" });
  assert.deepEqual(copied, ["npm test"]);
  const none = createModUiBasics("demo", fakeUi().ui, new AbortController().signal, "terminal", async () => false);
  assert.deepEqual(await none.copy({ text: "x" }), { isCopied: false, reason: "no-clipboard" });
  const headless = createModUiBasics("demo", fakeUi().ui, new AbortController().signal, null, async () => true);
  assert.deepEqual(await headless.copy({ text: "x" }), { isCopied: false, reason: "no-surface" });
  await assert.rejects(ok.copy({ text: 1 } as never), /testo/);
});

test("ui.selection answers undefined while the terminal has no mod selection", async () => {
  assert.equal(await createModUiBasics("demo", fakeUi().ui, new AbortController().signal).selection(), undefined);
});

test("ui.view switches the transcript through the host and denies what it cannot show", async () => {
  const views: (string | undefined)[] = [];
  const fake = fakeUi();
  const ui = { ...fake.ui, view: (agentId?: string) => { views.push(agentId); return agentId !== "gone"; } };
  const basics = createModUiBasics("demo", ui, new AbortController().signal);
  assert.deepEqual(await basics.view({ agentId: "a1" }), {});
  assert.deepEqual(await basics.view({}), {});
  assert.match((await basics.view({ agentId: "gone" })).deny ?? "", /gone/);
  assert.deepEqual(views, ["a1", undefined, "gone"]);
  assert.match((await createModUiBasics("demo", fake.ui, new AbortController().signal).view({})).deny ?? "", /client/);
});
