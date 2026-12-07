import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildConfig } from "../src/core/config.js";
import { saveGlobalSettings } from "../src/core/settings.js";
import { Session } from "../src/core/session.js";
import { runTurn } from "../src/core/agent.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { OpenAIOAuthProvider } from "../src/providers/openai-oauth.js";
import { OpenAICompatProvider } from "../src/providers/openai-compat.js";
import { withRetry, DEFAULT_RETRY } from "../src/providers/retry.js";
import type { CompletionRequest, Provider } from "../src/core/types.js";
import { buildUsageFooter } from "../src/tui/usage-footer.js";
import { SessionUsageState } from "../src/tui/session-usage.js";
import { CostTracker } from "../src/tui/cost-tracker.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import type { TuiTheme } from "../src/tui/branding.js";

test("fast preference persists, defaults off and environment can explicitly disable it", () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-fast-"));
  const env = { TALOS_CONFIG_DIR: join(cwd, "settings") };
  assert.equal(buildConfig({ cwd, env }).fast, false);
  assert.equal(saveGlobalSettings(env, { fast: true }), true);
  assert.equal(buildConfig({ cwd, env }).fast, true);
  assert.equal(buildConfig({ cwd, env: { ...env, TALOS_FAST: "0" } }).fast, false);
  saveGlobalSettings(env, { fast: false });
  assert.equal(buildConfig({ cwd, env }).fast, false);
});

test("agent sends priority only for an enabled, supporting provider", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-fast-loop-"));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_HOST_PROFILE: "chat" };
  const config = buildConfig({ cwd, env });
  for (const [fast, supported] of [[true, true], [false, true], [true, false]]) {
    let tier: string | undefined;
    const provider: Provider = { id: "test", models: [], supportsFastMode: supported,
      async complete(request) { tier = request.serviceTier; return { text: "ok", toolCalls: [], stopReason: "end" }; } };
    const wrapped = withRetry(provider, DEFAULT_RETRY);
    assert.equal(wrapped.supportsFastMode, supported);
    await runTurn({ provider: wrapped, config: { ...config, fast }, env, tools: new ToolRegistry(),
      session: Session.create(config.sessionDir, `${fast}-${supported}`), confirm: async () => true },
    "ciao", () => {}, new AbortController().signal);
    assert.equal(tier, fast && supported ? "priority" : undefined);
  }
});

test("provider payloads carry Fast for ChatGPT/OpenAI without leaking it to compatible hosts", async () => {
  const original = globalThis.fetch;
  const bodies: Record<string, unknown>[] = [];
  globalThis.fetch = (async () => new Response("", { status: 500 })) as typeof fetch;
  const request: CompletionRequest = { model: "gpt-test", system: "test", messages: [], tools: [], maxTokens: 64,
    serviceTier: "priority", signal: new AbortController().signal };
  try {
    const oauth = new OpenAIOAuthProvider({ accessToken: "test", refreshToken: "", expiresAt: 0 }, {});
    globalThis.fetch = (async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response('data: {"type":"response.completed","response":{"status":"completed"}}\n\n',
        { headers: { "content-type": "text/event-stream" } });
    }) as typeof fetch;
    await oauth.complete(request);
    globalThis.fetch = (async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        { headers: { "content-type": "text/event-stream" } });
    }) as typeof fetch;
    await new OpenAICompatProvider("openai", "OpenAI", "https://api.openai.com/v1", "test").complete(request);
    await new OpenAICompatProvider("other", "Other", "https://api.openai.com.other.invalid/v1", "test").complete(request);
    await oauth.complete({ ...request, serviceTier: undefined });
    assert.deepEqual(bodies.map(b => b.service_tier), ["priority", "priority", undefined, undefined]);
  } finally { globalThis.fetch = original; }
});

test("fast badge stays beside the model, disappears when off, and fits narrow footers", () => {
  const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
  const state = new SessionUsageState(new CostTracker());
  for (const width of [24, 40, 80, 140]) {
    const data = { model: "chatgpt/gpt-6-astra", cwd: "/test", width, effort: "medium", fast: true };
    const rows = buildUsageFooter(data, theme, state, "chatgpt");
    assert.match(rows.slice(1).join(" "), /fast/);
    if (width >= 40) assert.match(plainText(rows[1]!), / · fast · medium/);
    if (width >= 80) assert.match(plainText(rows[1]!), /gpt-6-astra · fast · medium/);
    for (const row of rows) assert.ok(terminalWidth(row) < width);
    assert.doesNotMatch(buildUsageFooter({ ...data, fast: false }, theme, state, "chatgpt").join(" "), /fast/);
  }
});
