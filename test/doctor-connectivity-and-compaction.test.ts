import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apiConnectivityCheck, withCheck } from "../src/core/doctor-connectivity.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { AUTO_COMPACTION_ATTEMPTS, autoCompactionGaveUp, recordAutoCompactionFailure, recordAutoCompactionSuccess, resetAutoCompaction } from "../src/core/compaction-giveup.js";
import type { Provider } from "../src/core/types.js";

const env = () => { const home = mkdtempSync(join(tmpdir(), "doctor-api-")); return { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, ".config") }; };
const registry = (provider: Provider) => () => { const reg = new ProviderRegistry(); reg.register(provider); return reg; };
const base: Provider = { id: "anthropic", label: "Anthropic", models: ["claude-sonnet-4-6"], complete: async () => ({ text: "", toolCalls: [], stopReason: "end", usage: { inputTokens: 0, outputTokens: 0 } }) };

test("doctor: la connessione API e' ok, fallita o non testata con il motivo", async () => {
  const model = "anthropic/claude-sonnet-4-6";
  const ok = await apiConnectivityCheck({ model, env: env() }, registry({ ...base, listModels: async () => [{ id: "a" }, { id: "b" }] as never }));
  assert.equal(ok.status, "ok");
  assert.match(ok.detail, /2 modelli/);
  const failed = await apiConnectivityCheck({ model, env: env() }, registry({ ...base, listModels: async () => { throw new Error("HTTP 401 unauthorized"); } }));
  assert.equal(failed.status, "fail");
  assert.match(failed.detail, /401/);
  const untested = await apiConnectivityCheck({ model, env: env() }, registry(base));
  assert.equal(untested.status, "warn");
  assert.match(untested.detail, /non testata/);
  const empty = await apiConnectivityCheck({ model, env: env() }, () => new ProviderRegistry());
  assert.match(empty.detail, /nessun provider/);
  const report = withCheck({ cwd: "/tmp", checks: [{ id: "runtime", label: "runtime", status: "ok", detail: "" }], status: "ok" }, failed);
  assert.equal(report.status, "fail");
  assert.equal(report.checks.length, 2);
});

test("compattazione automatica: avvisa a ogni errore e si ferma dopo i tentativi, un successo azzera", () => {
  const session = {};
  for (let attempt = 1; attempt < AUTO_COMPACTION_ATTEMPTS; attempt++) assert.match(recordAutoCompactionFailure(session, new Error("timeout")), /riprovo/);
  assert.equal(autoCompactionGaveUp(session), false);
  assert.match(recordAutoCompactionFailure(session, new Error("timeout")), /sospesa.*\/compact/);
  assert.equal(autoCompactionGaveUp(session), true);
  resetAutoCompaction(session);
  assert.equal(autoCompactionGaveUp(session), false);
  recordAutoCompactionFailure(session, "x");
  recordAutoCompactionSuccess(session);
  assert.equal(autoCompactionGaveUp(session), false);
});
