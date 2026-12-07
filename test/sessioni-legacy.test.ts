import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { migrateLegacySession, hasLegacySessionData } from "../src/core/session-migration.js";
import { readSessionUsage } from "../src/core/session-usage.js";
import { ToolOutputStore } from "../src/core/tool-result-store.js";
import { MemoryStore } from "../src/gobidgroup/memory-store.js";
import { RoomMemory } from "../src/gobidgroup/room-memory.js";
import { contextProjectKey, loadContextFrame } from "../src/gobidgroup/context-fabric.js";
import { legacySession } from "./sessioni-legacy-fixture.js";

function files(dir: string): string[] {
  const out: string[] = [];
  const walk = (path: string) => {
    for (const name of readdirSync(path, { withFileTypes: true })) {
      const child = join(path, name.name);
      if (name.isDirectory()) walk(child); else out.push(relative(dir, child).replaceAll("\\", "/"));
    }
  };
  walk(dir);
  return out.sort();
}

test("migrazione: una sessione del vecchio layout diventa <id>.jsonl + <id>/ senza perdere dati", () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-legacy-cwd-"));
  const dir = mkdtempSync(join(tmpdir(), "talos-legacy-"));
  const id = "s-vecchia";
  const { frame, attachment } = legacySession(dir, id, cwd);
  assert.equal(files(dir).length, 10);
  assert.equal(readSessionUsage(dir, id).records.length, 1);
  assert.equal(MemoryStore.open(dir, id).count(), 2);
  assert.deepEqual(loadContextFrame(dir, id, contextProjectKey(cwd), false), frame);

  const dry = migrateLegacySession(dir, id, { dryRun: true });
  assert.deepEqual([...dry.components].sort(), ["attachments", "context_frame", "memory", "rooms", "timing", "tool-outputs", "usage"]);
  assert.equal(files(dir).length, 10, "il dry-run non tocca nulla");

  const report = migrateLegacySession(dir, id);
  assert.deepEqual([...report.components].sort(), [...dry.components].sort());
  assert.deepEqual(files(dir), [
    ".context-frames.jsonl",
    "project-x.tuner.json",
    `${id}.jsonl`,
    `${id}/attachments/${attachment}.json`,
    `${id}/tool-outputs/index.json`,
    `${id}/tool-outputs/tr1.txt`,
  ]);
  assert.equal(hasLegacySessionData(dir, id), false);
  const session = Session.load(dir, id);
  assert.equal(session.history().length, 2);
  assert.equal(readSessionUsage(dir, id).records[0]?.usage?.outputTokens, 4);
  assert.deepEqual(MemoryStore.open(dir, id).all().map((e) => e.id), ["E1", "E2"]);
  const rooms = RoomMemory.open(dir, id);
  assert.equal(rooms.count(), 1);
  assert.equal(rooms.attachmentMedia(["R1"]).length, 1);
  assert.equal(ToolOutputStore.open(dir, id).text("tr1"), "output storico");
  assert.deepEqual(loadContextFrame(dir, id, contextProjectKey(cwd), false), frame);
  assert.deepEqual(migrateLegacySession(dir, id).components, []);
});

test("resume: bootstrap con sessionId compatta la sessione vecchia e la riprende", async () => {
  const root = mkdtempSync(join(tmpdir(), "talos-legacy-resume-"));
  const cwd = join(root, "workspace");
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = {
    HOME: join(root, "home"), USERPROFILE: join(root, "home"), TALOS_CONFIG_DIR: join(root, "home", ".talos"),
    TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_NO_SKILLS: "1", TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0",
  };
  try {
    const sessionDir = buildConfig({ cwd, env }).sessionDir;
    legacySession(sessionDir, "s-ripresa", cwd);
    const harness = await bootstrap({ cwd, env, sessionId: "s-ripresa" });
    try {
      assert.equal(harness.session.id, "s-ripresa");
      assert.equal(harness.session.history().length, 2);
      assert.equal(existsSync(join(sessionDir, "s-ripresa.memory.events.jsonl")), false);
      assert.equal(existsSync(join(sessionDir, "usage")), false);
      assert.equal(existsSync(join(sessionDir, "s-ripresa", "tool-outputs", "tr1.txt")), true);
      assert.match(readFileSync(join(sessionDir, "s-ripresa.jsonl"), "utf8"), /"type":"migration"/);
    } finally { harness.dispose?.(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
