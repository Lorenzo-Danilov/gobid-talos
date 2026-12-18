import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseReleaseNotes, readSeenVersion, selectReleaseNotes } from "../src/core/release-notes.js";
import { runChangelogCommand } from "../src/tui/changelog-command.js";
import { BUILTIN_COMMANDS } from "../src/tui/commands.js";

const raw = [
  { tag_name: "v0.1.23", name: "Talos 0.1.23", body: "- fix del sandbox\n- novita' MCP", draft: false, prerelease: false, published_at: "2026-12-10T10:00:00Z" },
  { tag_name: "v0.1.25", name: "Talos 0.1.25", body: "- /fork duplica la chat\n- ACP v2", draft: false, prerelease: false, published_at: "2026-12-16T10:00:00Z" },
  { tag_name: "v0.1.24", name: "", body: "- immagini nei prompt RPC", draft: false, prerelease: false, published_at: "2026-12-14T10:00:00Z" },
  { tag_name: "v0.1.26-beta.1", name: "beta", body: "x", draft: false, prerelease: true },
  { tag_name: "v0.1.27", name: "bozza", body: "x", draft: true, prerelease: false },
];

test("release-notes: ordina, scarta bozze e prerelease, sceglie le versioni nuove", () => {
  const notes = parseReleaseNotes(raw);
  assert.deepEqual(notes.map(note => note.version), ["0.1.25", "0.1.24", "0.1.23"]);
  assert.equal(notes[1]!.name, "v0.1.24");
  assert.deepEqual(selectReleaseNotes(notes, { currentVersion: "0.1.25", seenVersion: "0.1.23" }).map(note => note.version), ["0.1.25", "0.1.24"]);
  assert.deepEqual(selectReleaseNotes(notes, { currentVersion: "0.1.24", seenVersion: null }).map(note => note.version), ["0.1.24"]);
  assert.deepEqual(selectReleaseNotes(notes, { currentVersion: "0.1.25", seenVersion: "0.1.25" }).map(note => note.version), ["0.1.25"]);
  assert.deepEqual(selectReleaseNotes(notes, { currentVersion: "0.1.25", query: "sandbox" }).map(note => note.version), ["0.1.23"]);
});

test("/changelog: mostra le novita' e ricorda la versione vista, la ricerca non la aggiorna", async () => {
  const env = { ...process.env, TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "changelog-")) };
  const out: string[] = [], host = { env, currentVersion: "0.1.25", load: async () => parseReleaseNotes(raw), write: (text: string) => out.push(text) };
  await runChangelogCommand("fork", host);
  assert.match(out[0]!, /fork duplica/);
  assert.doesNotMatch(out[0]!, /ACP v2/);
  assert.equal(readSeenVersion(env), null);
  await runChangelogCommand("", host);
  assert.match(out[1]!, /0\.1\.25/);
  assert.equal(readSeenVersion(env), "0.1.25");
  await runChangelogCommand("", { ...host, load: async () => null });
  assert.match(out[2]!, /releases/);
  assert.ok(BUILTIN_COMMANDS.some(command => command.name === "changelog" && command.aliases?.includes("release-notes")));
});
