import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { ToolOutputStore } from "../src/core/tool-result-store.js";
import { runTurn } from "../src/core/agent.js";
import { estimateMessagesTokens } from "../src/core/compaction.js";
import { ContextMeter } from "../src/tui/context-meter.js";
import { buildContextBar } from "../src/tui/context-bar.js";
import { terminalWidth, plainText } from "../src/tui/terminal-text.js";
import type { TuiTheme } from "../src/tui/branding.js";
import type { Provider } from "../src/core/types.js";

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "talos-context-meter-"));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_HOST_PROFILE: "chat",
    TALOS_TOOL_INDEX_TRIGGER: "10000", TALOS_TOOL_INDEX_KEEP: "6000", TALOS_TOOL_INDEX_KEEP_RECENT: "1" };
  const config = buildConfig({ cwd, env });
  const session = Session.create(config.sessionDir, "meter");
  return { config: { ...config, model: "fake/model", contextWindow: 1_000_000,
    compaction: { ...config.compaction, enabled: false, perRoom: false } }, env, session, tools: new ToolRegistry() };
}

function appendOutput(source: ReturnType<typeof fixture>, id: string, tokens: number, archived = true) {
  source.session.append({ role: "assistant", content: [{ type: "tool_call", id, name: "read_file", input: {} }] });
  const output = "x".repeat(tokens * 4);
  source.session.append({ role: "tool", content: [{ type: "tool_result", callId: id, output, isError: false }] });
  if (archived) ToolOutputStore.open(source.config.sessionDir, source.session.id).put(id, "read_file", output);
}

test("117k archived leave the live count and remain in the archive after restart; the request ledger is authoritative", async () => {
  const source = fixture();
  appendOutput(source, "old", 117000);
  appendOutput(source, "recent", 2000);
  const meter = new ContextMeter();
  const before = meter.read(source);
  assert.equal(before.archived.reduce((n, b) => n + b.tokens, 0), 117000);
  assert.ok(before.tokens < 10000, "the archived body is not counted in the live context");
  assert.equal(meter.read(source), before, "typing reuses the cached projection");
  const reopened = { ...source, session: Session.load(source.config.sessionDir, source.session.id) };
  assert.deepEqual(new ContextMeter().read(reopened), before);
  let observed = false;
  const provider: Provider = { id: "fake", models: ["model"], async complete() { return { text: "ok", toolCalls: [], stopReason: "end" }; } };
  await runTurn({ ...source, provider, confirm: async () => true }, "continua", e => {
    if (e.type === "context_window") {
      meter.observe(source, e.ledger);
      assert.equal(meter.read(source).tokens, e.ledger.tokens);
      assert.equal(meter.read(source).archived.reduce((n, b) => n + b.tokens, 0), 117000);
      observed = true;
    }
  }, new AbortController().signal);
  assert.equal(observed, true);
});

test("compaction, checkout and new sessions update the archive without double counting", () => {
  const source = fixture();
  appendOutput(source, "old", 117000);
  const kept = source.session.append({ role: "user", content: [{ type: "text", text: "adesso" }] });
  appendOutput(source, "recent", 2000);
  const prefix = source.session.nodeChain().slice(0, 2).map(node => node.message);
  const meter = new ContextMeter();
  const before = meter.read(source);
  source.session.compact("riassunto", kept.id, 150000);
  const compacted = meter.read(source);
  assert.equal(compacted.archived.reduce((n, b) => n + b.tokens, 0), estimateMessagesTokens(prefix));
  assert.notEqual(compacted, before, "compaction can change history without changing the head");
  assert.ok(compacted.tokens < 10000);
  source.session.checkout(source.session.nodeChain()[0]!.id);
  assert.equal(meter.read(source).archived.length, 0, "another branch does not inherit the compacted archive");
  const other = { ...source, session: Session.create(source.config.sessionDir, "other") };
  assert.equal(meter.read(other).archived.length, 0);
});

test("live refreshes reuse archived token estimates and bounded node chains", () => {
  const source = fixture();
  let reads = 0;
  const content = [{ type: "text" as const, text: "old transcript ".repeat(1000) }];
  const root = source.session.append({ role: "user", get content() { reads++; return content; } });
  const kept = source.session.append({ role: "user", content: [{ type: "text", text: "current" }] });
  source.session.compact("summary", kept.id, 4000);
  const meter = new ContextMeter();
  const archived = meter.read(source).archived;
  const chain = source.session.nodeChain.bind(source.session);
  source.session.nodeChain = firstId => {
    assert.ok(firstId, "live refresh must not traverse the full archive");
    return chain(firstId);
  };
  reads = 0;
  const next = source.session.append({ role: "user", content: [{ type: "text", text: "next" }] });
  assert.deepEqual(meter.read(source).archived, archived);
  assert.equal(reads, 0);
  source.session.nodeChain = chain;
  source.session.compact("new summary", next.id, 4000);
  assert.ok(meter.read(source).archived.length > archived.length);
  assert.equal(reads, 0, "a new checkpoint reuses old immutable message estimates");
  assert.deepEqual(chain(next.id).map(node => node.id), [next.id]);
  source.session.checkout(root.id);
  assert.deepEqual(chain(next.id).map(node => node.id), [root.id], "an unrelated boundary does not cut a branch");
  assert.equal(meter.read(source).archived.length, 0);
  assert.equal(source.session.nodeCount, 3);
});

test("an output without a recoverable archive stays active", () => {
  const source = fixture();
  appendOutput(source, "unavailable", 117000, false);
  appendOutput(source, "recent", 2000);
  const reading = new ContextMeter().read(source);
  assert.equal(reading.archived.length, 0);
  assert.ok(reading.tokens >= 119000);
});

const theme = new Proxy({}, { get: (_, key) => (s: string) => `\x1b[${key === "accent" ? "38;2;190;242;100" : "90"}m${s}\x1b[0m` }) as TuiTheme;
test("context bar separates archive, model capacity and compaction threshold", () => {
  const archive = [{ at: 1, tokens: 2_000_000 }];
  const line = buildContextBar(200000, 1_000_000, archive, 119, theme, "", 300000);
  assert.match(plainText(line), /attivo 200k.*compatta a 300k.*modello 1M.*archivio 2M/);
  assert.doesNotMatch(plainText(line), /×/);
  assert.equal((plainText(line).match(/%/g) ?? []).length, 1, "only active context has a percentage");
  const empty = buildContextBar(200000, 1_000_000, [], 119, theme, "", 300000);
  assert.match(plainText(line), /200k \(20%\)/);
  assert.match(plainText(empty), /200k \(20%\)/);
  assert.doesNotMatch(plainText(line), /[#]{1,}|-{3,}/);
  for (const width of [20, 24, 32, 48, 80, 120]) {
    const rendered = buildContextBar(25000, 100000, archive, width, theme);
    assert.ok(terminalWidth(rendered) <= width);
    if (width >= 32) assert.match(plainText(rendered), /25k.*2M/);
  }
});
