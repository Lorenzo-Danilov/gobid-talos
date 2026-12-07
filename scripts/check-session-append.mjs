import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../dist/core/session.js";
import { ToolRegistry } from "../dist/tools/registry.js";
import { modSessionAppend } from "../dist/tools/mod-session-append.js";

const directory = mkdtempSync(join(tmpdir(), "talos-note-smoke-"));
const life = new AbortController();
try {
  const session = Session.create(directory), tools = new ToolRegistry();
  tools.register(modSessionAppend, true);
  const ctx = { cwd: directory, tools, sessionId: session.id, signal: life.signal, confirm: async () => true,
    appendSessionNote: (id, message) => session.append(message, id) };
  const result = JSON.parse(await tools.middleware.withOrigin({ plugin: "smoke", tier: "user" }, () => modSessionAppend.handler({
    message: { type: "user", content: [{ type: "text", text: "native note" }] },
  }, ctx)));
  assert.equal(session.nodeCount, 1);
  const stored = Session.load(directory, session.id).nodeChain()[0];
  assert.equal(stored.id, result.uuid);
  assert.deepEqual(stored.message.origin, { kind: "plugin", name: "smoke" });
  assert.equal(stored.message.visibility, "hidden");
  assert.equal(stored.message.isMeta, true);
  assert.match(JSON.stringify(stored.message.content), /PLUGIN_CONTEXT.*smoke.*native note/s);
  assert.throws(() => session.append(stored.message, result.uuid), /duplicato/);
  console.log("PASS compiled Node note append, durable UUID, provenance and duplicate protection");
} finally { life.abort(); rmSync(directory, { recursive: true, force: true }); }
