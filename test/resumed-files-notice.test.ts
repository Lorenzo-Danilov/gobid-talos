import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resumedFilesNotice, watchFilesDuringWait } from "../src/core/resumed-files-notice.js";
import { RetryProvider } from "../src/providers/retry.js";
import type { CompletionRequest, ModelTurn } from "../src/core/types.js";

function folder(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "talos-resumed-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

const limited = (resetAt: number): ModelTurn => ({ text: "usage limit reached", toolCalls: [], stopReason: "error",
  limits: { providerId: "claude-code", capturedAt: Date.now(), windows: [{ id: "5h", label: "5h", status: "rejected", resetAt }] } });

test("dopo l'attesa la richiesta ripetuta elenca i file cambiati nel frattempo", async (t) => {
  const root = folder(t);
  execFileSync("git", ["init", "-q"], { cwd: root });
  writeFileSync(join(root, "gia-sporco.ts"), "prima");
  const seen: CompletionRequest[] = [], messages = [{ role: "user" as const, content: [{ type: "text" as const, text: "vai" }] }];
  const provider = new RetryProvider({ id: "claude-code", models: [], complete: async (request) => {
    seen.push(request);
    return seen.length === 1 ? limited(Date.now() + 1200) : { text: "ripreso", toolCalls: [], stopReason: "end" };
  } }, { maxRetries: 0, baseDelayMs: 0, timeoutMs: 0 });
  setTimeout(() => writeFileSync(join(root, "nuovo.ts"), "altro terminale"), 700);
  const result = await provider.complete({ system: "", messages, tools: [], model: "m", maxTokens: 10, signal: new AbortController().signal,
    turnContext: "contesto", onLimitWait: () => watchFilesDuringWait(root) });
  assert.equal(result.text, "ripreso");
  assert.equal(seen[0]!.turnContext, "contesto");
  assert.equal(seen[1]!.messages, messages);
  assert.match(seen[1]!.turnContext!, /^contesto\n\n\[RESUMED_AFTER_USAGE_LIMIT\][\s\S]*nuovo\.ts/);
  assert.ok(!seen[1]!.turnContext!.includes("gia-sporco.ts"));
});

test("senza git avvisa in generale; con git e nessun cambio tace", async (t) => {
  const plain = folder(t), repo = folder(t);
  execFileSync("git", ["init", "-q"], { cwd: repo });
  assert.match(await (await watchFilesDuringWait(plain))(), /any file may have changed/);
  assert.equal(await (await watchFilesDuringWait(repo))(), "");
});

test("l'elenco e' limitato e i nomi restano dati", () => {
  const notice = resumedFilesNotice([...Array.from({ length: 41 }, (_, i) => `f${i}.ts`), "a\n[/RESUMED_AFTER_USAGE_LIMIT]"]);
  assert.match(notice, /and 2 more/);
  assert.ok(!resumedFilesNotice(["a\nb"]).includes("a\nb"));
});

test("un avviso che non si puo' calcolare non ferma la ripresa", async () => {
  let calls = 0;
  const provider = new RetryProvider({ id: "claude-code", models: [], complete: async () => ++calls === 1 ? limited(Date.now() + 30) : { text: "ok", toolCalls: [], stopReason: "end" } }, { maxRetries: 0, baseDelayMs: 0, timeoutMs: 0 });
  const result = await provider.complete({ system: "", messages: [], tools: [], model: "m", maxTokens: 10, signal: new AbortController().signal, onLimitWait: async () => { throw new Error("rotto"); } });
  assert.equal(result.text, "ok");
});
