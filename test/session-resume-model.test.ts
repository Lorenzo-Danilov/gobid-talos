import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runTurn } from "../src/core/agent.js";
import { bootstrap } from "../src/core/bootstrap.js";
import { lastSessionModel } from "../src/core/session-model-restore.js";
import { saveSessionUsage } from "../src/core/session-usage.js";
import type { CompletionRequest, Provider } from "../src/core/types.js";

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), "talos-resume-model-"));
  const cwd = join(root, "workspace");
  const home = join(root, "home");
  mkdirSync(cwd);
  const env: NodeJS.ProcessEnv = {
    HOME: home, USERPROFILE: home, TALOS_CONFIG_DIR: join(home, ".talos"),
    TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_AUTO_TITLE: "0",
    TALOS_NO_SKILLS: "1", TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0",
  };
  return { cwd, env, clean: () => rmSync(root, { recursive: true, force: true }) };
}

function fixture(id: string, seen: string[]): Provider {
  return {
    id, models: ["m"],
    complete: async (request: CompletionRequest) => {
      seen.push(`${id}/${request.model}`);
      return { text: "ok", toolCalls: [], stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 1 } };
    },
  };
}

test("resume: una sessione ripresa continua con il suo modello, non con quello della sessione attiva", async () => {
  const box = sandbox();
  try {
    const harness = await bootstrap(box);
    try {
      const seen: string[] = [];
      harness.providers.register(fixture("alpha", seen));
      harness.providers.register(fixture("beta", seen));
      const turn = (prompt: string) => runTurn(harness.deps(async () => true), prompt, () => {}, new AbortController().signal);

      harness.setModel("alpha/m");
      await turn("prima sessione");
      const first = harness.session.id;
      assert.equal(lastSessionModel(harness.config.sessionDir, first), "alpha/m");

      harness.newSession();
      harness.setModel("beta/m");
      await turn("seconda sessione");
      const second = harness.session.id;

      harness.loadSession(first);
      assert.equal(harness.config.model, "alpha/m");
      seen.length = 0;
      await turn("di nuovo nella prima");
      assert.ok(seen.length > 0 && seen.every(model => model === "alpha/m"), seen.join(", "));

      harness.loadSession(second);
      assert.equal(harness.config.model, "beta/m");
      harness.loadSession(first);
      harness.newSession();
      assert.equal(harness.config.model, "beta/m");

      harness.loadSession(first);
      harness.setModel("beta/m");
      seen.length = 0;
      await turn("cambio esplicito");
      assert.ok(seen.every(model => model === "beta/m"), seen.join(", "));
      harness.newSession();
      assert.equal(harness.config.model, "beta/m");
    } finally { harness.dispose(); }
  } finally { box.clean(); }
});

test("resume: senza righe usage, o se il provider non c'e' piu', resta il modello corrente", async () => {
  const box = sandbox();
  try {
    const harness = await bootstrap(box);
    try {
      harness.providers.register(fixture("alpha", []));
      harness.setModel("alpha/m");
      const empty = harness.session.id;
      harness.newSession();
      const gone = harness.session.id;
      saveSessionUsage(harness.config.sessionDir, gone, { id: "u1", sessionId: gone, providerId: "sparito", model: "sparito/m", at: Date.now() });

      harness.loadSession(empty);
      assert.equal(harness.config.model, "alpha/m");
      harness.loadSession(gone);
      assert.equal(harness.config.model, "alpha/m");
    } finally { harness.dispose(); }
  } finally { box.clean(); }
});

test("resume: i modelli ausiliari (titoli, revisioni, compattazione) non decidono la ripresa", () => {
  const box = sandbox();
  try {
    const dir = join(box.cwd, "sessions");
    const id = "s-modelli";
    const now = Date.now();
    saveSessionUsage(dir, id, { id: "a", sessionId: id, providerId: "alpha", model: "alpha/m", at: now - 3000, purpose: "context" });
    saveSessionUsage(dir, id, { id: "b", sessionId: id, providerId: "beta", model: "beta/m", at: now - 2000 });
    saveSessionUsage(dir, id, { id: "c", sessionId: id, providerId: "gamma", model: "gamma/titoli", at: now - 1000, purpose: "auxiliary" });
    saveSessionUsage(dir, id, { id: "d", sessionId: id, providerId: "gamma", model: "gamma/riassunti", at: now, purpose: "compaction" });
    assert.equal(lastSessionModel(dir, id), "beta/m");
    assert.equal(lastSessionModel(dir, "s-vuota"), undefined);
  } finally { box.clean(); }
});
