import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Harness } from "../src/core/bootstrap.js";
import type { CompletionRequest } from "../src/core/types.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { Session } from "../src/core/session.js";
import { composeFeedbackDraft } from "../src/tui/feedback-draft.js";

test("feedback AI drafts use the selected model, bounded recent context and no tools; credentials remain masked", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "feedback-ai-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const secret = "FeedbackPassword9387";
  writeFileSync(join(cwd, ".env"), `PASSWORD=${secret}`);
  const session = Session.create(join(cwd, "sessions"), "feedback");
  const history = [{ role: "user" as const, content: [{ type: "text" as const, text: "private history ".repeat(1000) + secret }] }];
  const providers = new ProviderRegistry();
  let seen: CompletionRequest | undefined;
  let text = JSON.stringify({ title: "MCP list does not refresh", description: `Observed: list stays empty. ${secret}` });
  providers.register({ id: "fixture", models: ["model"], complete: async request => { seen = request; return { text, toolCalls: [], stopReason: "end" }; } });
  const harness = { providers, config: { cwd, model: "fixture/model", sessionDir: join(cwd, "sessions") },
    session: { id: session.id, history: () => history }, fsRoots: [] } as unknown as Harness;
  const draft = await composeFeedbackDraft(harness, `Server does not appear ${secret}`, new AbortController().signal);
  assert.equal(draft.title, "MCP list does not refresh");
  assert.ok(!draft.description.includes(secret));
  assert.equal(seen?.model, "model"); assert.deepEqual(seen?.tools, []);
  assert.ok(JSON.stringify(seen?.messages).length < 4000);
  assert.ok(!JSON.stringify(seen?.messages).includes(secret));
  assert.equal(history.length, 1);
  text = "not JSON";
  await assert.rejects(composeFeedbackDraft(harness, "problem", new AbortController().signal));
});
