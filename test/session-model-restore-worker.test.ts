import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lastSessionModel } from "../src/core/session-model-restore.js";
import { saveSessionUsage } from "../src/core/session-usage.js";
import { Session } from "../src/core/session.js";

test("il modello dei collaboratori non diventa quello della sessione principale", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-model-"));
  try {
    const main = Session.create(dir).id;
    const rec = (id: string, model: string, at: number, extra: Record<string, unknown> = {}) =>
      saveSessionUsage(dir, main, { id, sessionId: main, model, providerId: model.split("/")[0]!, at, purpose: "context", ...extra } as never);
    rec("u1", "claude-code/claude-opus-5-5", 1);
    rec("u2", "claude-code/claude-sonnet-5-5", 2, { actor: "sonnet-gate-kong", sessionId: `kw-${main}-x-1` });
    rec("u3", "claude-code/claude-sonnet-5-5", 3, { actor: "sonnet-gate-id" });
    assert.equal(lastSessionModel(dir, main), "claude-code/claude-opus-5-5");
    rec("u4", "claude-code/claude-sonnet-5-5", 4);
    assert.equal(lastSessionModel(dir, main), "claude-code/claude-sonnet-5-5");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
