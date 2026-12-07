import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../src/core/session.js";
import { sessionFilePath } from "../src/core/session.js";

const user = (text: string) => ({ role: "user" as const, content: [{ type: "text" as const, text }] });

test("una riga di cronologia mancante rende la cronologia incompleta e si vede", () => {
  const base = mkdtempSync(join(tmpdir(), "session-broken-"));
  const session = Session.create(base, "s-rotta");
  session.append(user("primo")); session.append(user("secondo")); session.append(user("terzo"));
  const file = sessionFilePath(base, "s-rotta");
  const lines = readFileSync(file, "utf8").split("\n");
  const second = lines.findIndex(line => line.includes("secondo"));
  writeFileSync(file, lines.filter((_, i) => i !== second).join("\n"));
  const loaded = Session.load(base, "s-rotta");
  assert.equal(loaded.historyIncomplete(), true);
  assert.deepEqual(loaded.history().map(m => (m.content[0] as { text: string }).text), ["terzo"]);
});

test("una sessione integra non segnala nulla", () => {
  const base = mkdtempSync(join(tmpdir(), "session-ok-"));
  const session = Session.create(base, "s-ok");
  session.append(user("uno")); session.append(user("due"));
  assert.equal(Session.load(base, "s-ok").historyIncomplete(), false);
  assert.equal(Session.create(base, "s-vuota").historyIncomplete(), false);
});
