import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { portableDraft, restoredDraft } from "../src/tui/draft-attachments.js";
import { showDrafts, stashDraft, type DraftHost } from "../src/tui/draft-menu.js";
import { DraftStash, MAX_DRAFT_CHARS, MAX_DRAFTS } from "../src/tui/draft-stash.js";
import { ImageRegistry } from "../src/tui/image-attachments.js";
import { PasteRegistry } from "../src/tui/paste-collapse.js";

function folder(t: TestContext): string {
  const base = mkdtempSync(join(tmpdir(), "talos-drafts-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return base;
}

test("drafts survive a restart in private files, newest first, and leave when taken back", t => {
  const base = folder(t); let clock = 1_800_000_000_000;
  const stash = new DraftStash(base, () => clock++);
  const first = stash.save("prima\nriga")!; stash.save("seconda");
  const again = new DraftStash(base); assert.deepEqual(again.list().map(draft => draft.text), ["seconda", "prima\nriga"]);
  if (process.platform !== "win32") for (const file of readdirSync(join(base, "drafts"))) assert.equal(statSync(join(base, "drafts", file)).mode & 0o777, 0o600);
  again.remove(first.id); again.remove("../seconda"); assert.deepEqual(again.list().map(draft => draft.text), ["seconda"]);
});

test("empty, huge, damaged and linked drafts are refused or skipped", { skip: process.platform === "win32" }, t => {
  const base = folder(t), stash = new DraftStash(base);
  assert.equal(stash.save("  "), undefined); assert.equal(stash.save("x".repeat(MAX_DRAFT_CHARS + 1)), undefined);
  for (let index = 0; index < MAX_DRAFTS; index++) assert.ok(stash.save("bozza " + index)); assert.equal(stash.save("una di troppo"), undefined);
  writeFileSync(join(base, "drafts", "9999999999999-aaaaaaaa.json"), "{"); assert.equal(stash.list().length, MAX_DRAFTS - 1);
  const other = folder(t); mkdirSync(join(other, "altrove")); symlinkSync(join(other, "altrove"), join(other, "drafts"));
  assert.deepEqual(new DraftStash(other).list(), []); assert.equal(new DraftStash(other).save("no"), undefined);
});

test("pasted texts come back whole and images are attached again from their file", t => {
  const base = folder(t), image = join(base, "foto.png"); writeFileSync(image, "x");
  const images = new ImageRegistry(), pastes = new PasteRegistry(), long = "riga\n".repeat(20);
  const text = "guarda " + images.addFile(image).ref + " e " + pastes.add(long).ref + " e [Image #9]", saved = portableDraft(text, images, pastes);
  assert.ok(saved.text.includes(long)); assert.deepEqual(saved.images, { 1: image });
  const later = new ImageRegistry(); later.addFile("/altra.png");
  const back = restoredDraft(saved, later); assert.match(back, /guarda \[Image #2\]/); assert.doesNotMatch(back, /#9/); assert.equal(later.get(2)?.path, image);
});

test("Ctrl+S empties the field, and in the empty field brings a draft back", async t => {
  const stash = new DraftStash(folder(t)), notices: string[] = []; let text = "da finire", pick = 0;
  const host: DraftHost = { stash, portable: value => ({ text: value, images: {} }), restored: draft => draft.text, frame: {} as DraftHost["frame"],
    ctl: { composerText: () => text, replaceComposer: value => { text = value; return true; }, setRoomStatus: label => { notices.push(label ?? ""); } },
    choose: (async (options: { options: readonly unknown[] }) => options.options[pick] ?? null) as never };
  await stashDraft(host); assert.equal(text, ""); assert.equal(stash.list().length, 1); assert.match(notices[0]!, /Ctrl\+S/);
  await stashDraft(host); assert.equal(text, "da finire"); assert.equal(stash.list().length, 0);
  text = "x".repeat(MAX_DRAFT_CHARS + 1); await stashDraft(host); assert.equal(text.length, MAX_DRAFT_CHARS + 1);
  stash.save("una"); await showDrafts(host, true); assert.equal(stash.list().length, 0);
});
