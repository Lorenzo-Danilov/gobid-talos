import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../../../src/core/session.js";
import { TeamMailbox } from "../../../src/core/team-mailbox.js";
import { PersistentKingdomChannel } from "../../../src/gobidgroup/kingdom-channel.js";
import { saveTeamHandoff } from "../../../src/gobidgroup/team-handoff.js";
import type { Message } from "../../../src/core/types.js";

const msg = (role: "user" | "assistant", text: string): Message => ({ role, content: [{ type: "text", text }] });
const dir = (t: TestContext): string => {
  const root = mkdtempSync(join(tmpdir(), "adv-mail-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};
function setup(t: TestContext) {
  const root = dir(t);
  const session = Session.create(root, "main");
  saveTeamHandoff(root, { id: "team1", sessionId: "main", members: [], done: false, failed: false, report: "" });
  const bus = new PersistentKingdomChannel(root);
  const mailbox = new TeamMailbox(session, root, {});
  const notify = () => mailbox.notify(async m => { session.append(m); }, () => {}, new AbortController().signal);
  return { root, session, bus, mailbox, notify };
}

test("notifica una sola volta e non la ripete dopo release()/compattazione", async t => {
  const h = setup(t);
  h.session.append(msg("user", "inizio"));
  h.bus.post("team1", "w", "orchestratore", "ciao", 1);
  assert.equal(await h.notify(), 1);
  const kept = h.session.append(msg("assistant", "ok"));
  h.session.compact("riassunto", kept.id, 1);
  h.session.release();
  assert.equal(await h.notify(), 0);
  const fresh = new TeamMailbox(Session.load(h.root, "main", { cold: true }), h.root, {});
  assert.equal(fresh.pending().length, 0, "le ricevute sopravvivono alla ricarica della sessione");
});

test("BUG: dopo un rewind prima della notifica la ricevuta resta in memoria e il messaggio non viene piu' notificato", async t => {
  const h = setup(t);
  const before = h.session.append(msg("user", "inizio"));
  h.bus.post("team1", "w", "orchestratore", "ciao", 1);
  assert.equal(await h.notify(), 1);
  h.session.append(msg("assistant", "ho visto"));
  h.session.checkout(before.id);
  assert.ok(!JSON.stringify(h.session.history()).includes("TALOS_TEAM_MESSAGE"));
  assert.equal(h.mailbox.pending().length, 1, "il messaggio non letto va ri-notificato dopo il rewind");
});

test("branch su nodo freddo: ricevute del ramo nuovo trovate, nessuna rilettura infinita", async t => {
  const h = setup(t);
  const a = h.session.append(msg("user", "a"));
  h.session.append(msg("assistant", "b"));
  h.session.release();
  h.session.checkout(a.id);
  h.bus.post("team1", "w", "orchestratore", "x", 1);
  assert.equal(await h.notify(), 1);
  h.session.release();
  assert.equal(await h.notify(), 0);
});
