import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildConfig } from "../src/core/config.js";
import { DEFAULT_FUSION, fusionAvailability, parseFusion } from "../src/core/fusion.js";
import { createToolRegistry, type Harness } from "../src/core/bootstrap.js";
import { runTurn } from "../src/core/agent.js";
import { Session } from "../src/core/session.js";
import type { AgentEvent, CompletionRequest, ModelTurn, Provider } from "../src/core/types.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { pickFusion } from "../src/tui/fusion-menu.js";
import type { selectOption } from "../src/tui/selector.js";
import type { InputControl } from "../src/tui/repl.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { agentLabel } from "../src/tui/agent-label.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";

const end = (text: string): ModelTurn => ({ text, stopReason: "end", toolCalls: [], usage: { inputTokens: 10, outputTokens: 2 } });
const call = (name: string, input: Record<string, unknown>): ModelTurn => ({ ...end(""), stopReason: "tool_use", toolCalls: [{ type: "tool_call", id: `${name}-${Math.random()}`, name, input }] });

test("Fusion configuration: defaults, legacy pair migration, env switches and model independence", () => {
  assert.deepEqual(parseFusion(true), DEFAULT_FUSION);
  assert.equal(parseFusion(null), null);
  assert.deepEqual(parseFusion({ mainModel: "chatgpt/gpt-6-astra", workerModel: "chatgpt/gpt-5.6-luna" }),
    { routes: ["chatgpt/gpt-6-astra", "chatgpt/gpt-5.6-luna"], gate: "guard", focus: true });
  assert.throws(() => parseFusion({ routes: ["gpt-5"] }), /qualified/);
  assert.throws(() => parseFusion({ gate: "yolo" }), /gate/);
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_FUSION: "1", TALOS_FUSION_ROUTES: "anthropic/claude-haiku-4-5, anthropic/claude-opus-4-8" };
  const config = buildConfig({ env, model: "anthropic/claude-sonnet-4-6" });
  assert.deepEqual(config.fusion?.routes, ["anthropic/claude-haiku-4-5", "anthropic/claude-opus-4-8"]);
  assert.equal(config.model, "anthropic/claude-sonnet-4-6");
  assert.equal(buildConfig({ env: { ...env, TALOS_FUSION: "0" } }).fusion, null);
});

test("Fusion availability needs only the OpenRouter key", () => {
  const base = { TALOS_NO_GLOBAL_CONFIG: "1" };
  assert.deepEqual(fusionAvailability(base), { ok: false, reason: "missing_openrouter" });
  assert.deepEqual(fusionAvailability({ ...base, OPENROUTER_API_KEY: "k" }), { ok: true });
});

test("main display follows language while saved team addresses remain compatible", () => {
  const original = getLanguage();
  try {
    for (const [lang, expected] of [["it", "principale"], ["en", "main"], ["es", "principal"], ["de", "Hauptagent"]] as const) {
      setLanguage(lang);
      assert.equal(agentLabel("main"), expected); assert.equal(agentLabel("orchestratore"), expected);
    }
  } finally { setLanguage(original); }
});

function jevFetch(pick: (labels: string[], state: Record<string, unknown>) => string, seen: Record<string, unknown>[]): typeof fetch {
  return (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { state: Record<string, unknown>; questions: Record<string, { type: string; criteria?: Record<string, string> }> };
    seen.push(body.state);
    const answers: Record<string, unknown> = {};
    for (const [id, question] of Object.entries(body.questions)) {
      if (question.type === "noul") { answers[id] = { type: "noul", noul: id === "destructive" ? 0.01 : 0.95 }; continue; }
      const labels = Object.keys(question.criteria!);
      const chosen = pick(labels, body.state);
      const rest = (1 - 0.9) / (labels.length - 1);
      answers[id] = { type: "choice", choice: chosen, confidence: 0.85,
        probabilities: Object.fromEntries(labels.map(label => [label, label === chosen ? 0.9 : rest])) };
    }
    return new Response(JSON.stringify({ model: "jev-1.13.0", answers, usage: { input_tokens: 100 } }), { status: 200 });
  }) as typeof fetch;
}

test("Fusion turn routes a new task, enforces the step focus and passes actions through the gate", { timeout: 30000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), "talos-fusion-turn-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0", TALOS_MAX_COMPLETION_REPAIRS: "0", TALOS_TOOL_PROFILE: "standard",
    TALOS_AUTO_TITLE: "0", TALOS_MODELS_DEV: "0", OPENROUTER_API_KEY: "sk-or-test", TALOS_FUSION_RECEIPTS: "0" };
  const fusion = { routes: ["demo/fast"], gate: "guard" as const, focus: true };
  const config = { ...buildConfig({ cwd: root, env }), model: "demo/strong", fusion };
  const requests: CompletionRequest[] = [];
  let step = 0;
  const provider: Provider = { id: "demo", models: ["strong", "fast"], async complete(request) {
    requests.push(request);
    step += 1;
    if (step === 1) return call("bash", { command: "echo hi > out.txt" });
    if (step === 2) return call("write_file", { path: "note.txt", content: "ok" });
    return end("done");
  } };
  const providers = new ProviderRegistry(); providers.register(provider);
  const session = Session.create(config.sessionDir), tools = createToolRegistry(env);
  const harness = { config: { ...config, model: "demo/strong" }, env, providers, tools, session } as unknown as Harness;
  const states: Record<string, unknown>[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = jevFetch(labels => labels.includes("route_1") ? "route_1" : labels.includes("implement") ? "implement" : labels[0]!, states);
  t.after(() => { globalThis.fetch = original; });
  const confirmations: string[] = [];
  const events: AgentEvent[] = [];
  await runTurn({ config: { ...config, model: "strong" }, env, provider, session, tools, fusionHarness: harness,
    confirm: async action => { confirmations.push(action); return true; } },
  "add a note file", event => events.push(event), new AbortController().signal);

  assert.ok(requests.every(request => request.model === "fast"), "the routed model serves the whole task");
  assert.match(String(requests[0]!.turnContext ?? JSON.stringify(requests[0]!.messages)), /Host-selected step/);
  const results = events.filter((event): event is Extract<AgentEvent, { type: "tool_result" }> => event.type === "tool_result");
  assert.match(results[0]!.result.output, /did not admit this tool/);
  assert.equal(results[1]!.result.isError, false);
  assert.deepEqual(confirmations, ["write_file"], "guard mode still asks the host for Jev-allowed actions");
  assert.equal(readFileSync(join(root, "note.txt"), "utf8"), "ok");
  assert.equal(existsSync(join(root, "out.txt")), false);
  assert.ok(events.some(event => event.type === "status" && event.label === "Fusion · route demo/fast"));
  assert.ok(states.some(state => state["schema"] === "talos-fusion-route-v1"));
});

test("Fusion without a Jev transport runs a normal turn and says why", async t => {
  const root = mkdtempSync(join(tmpdir(), "talos-fusion-offline-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0", TALOS_AUTO_TITLE: "0" };
  const config = { ...buildConfig({ cwd: root, env }), fusion: DEFAULT_FUSION };
  let calls = 0;
  const provider: Provider = { id: "demo", models: ["strong"], complete: async () => { calls += 1; return end("plain answer"); } };
  const session = Session.create(config.sessionDir), tools = createToolRegistry(env);
  const events: AgentEvent[] = [];
  await runTurn({ config, env, provider, session, tools, confirm: async () => true }, "hi", event => events.push(event), new AbortController().signal);
  assert.equal(calls, 1);
  assert.ok(events.some(event => event.type === "status" && /OpenRouter key/.test(event.label)));
});

test("Fusion menu toggles and persists settings, and switches off without an OpenRouter key", async t => {
  const root = mkdtempSync(join(tmpdir(), "talos-fusion-menu-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const providers = new ProviderRegistry();
  providers.register({ id: "demo", models: ["strong", "fast"], complete: async () => end("") });
  const env = { TALOS_CONFIG_DIR: root, TALOS_MODELS_DEV: "0", OPENROUTER_API_KEY: "k" };
  const harness = { config: { model: "demo/strong", effort: "low", fusion: null }, env, providers } as unknown as Harness;
  const theme = new Proxy({}, { get: () => (s: string) => s }) as TuiTheme;
  const ctl = { write() {}, refresh() {}, setRoomStatus() {} } as unknown as InputControl;
  const script = ["toggle", "gate", null];
  const select = (async (opts: Parameters<typeof selectOption>[0]) => {
    const key = script.shift();
    return key === null ? null : opts.options.find(option => option.key === key) ?? null;
  }) as typeof selectOption;
  assert.equal(await pickFusion(harness, ctl, theme, () => 80, select), true);
  assert.deepEqual(harness.config.fusion, { ...DEFAULT_FUSION, gate: "auto" });
  assert.deepEqual(JSON.parse(readFileSync(join(root, "config.json"), "utf8")).fusion, { routes: [], gate: "auto", focus: true });

  const clientEnv = { TALOS_CONFIG_DIR: root, TALOS_NO_GLOBAL_CONFIG: "1" };
  const client = { config: { model: "demo/strong", fusion: DEFAULT_FUSION }, env: clientEnv, providers } as unknown as Harness;
  assert.equal(await pickFusion(client, ctl, theme, () => 80, select), false);
  assert.equal(client.config.fusion, null);
});

test("Fusion stops asking for a focus after two abstentions and lets Jev refuse, never grant, desktop consent", { timeout: 30000 }, async t => {
  const { COMPUTER_USE_CONSENT } = await import("../src/tools/capabilities.js");
  const root = mkdtempSync(join(tmpdir(), "talos-fusion-abstain-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0", TALOS_MAX_COMPLETION_REPAIRS: "0", TALOS_TOOL_PROFILE: "standard",
    TALOS_AUTO_TITLE: "0", TALOS_MODELS_DEV: "0", OPENROUTER_API_KEY: "sk-or-test", TALOS_FUSION_RECEIPTS: "0" };
  const config = { ...buildConfig({ cwd: root, env }), model: "strong", fusion: { routes: [], gate: "auto" as const, focus: true } };
  let step = 0;
  let consent: string | null = "unset";
  const provider: Provider = { id: "demo", models: ["strong"], async complete() {
    step += 1;
    return step <= 4 ? call("read_file", { path: "missing.txt" }) : end("done");
  } };
  const session = Session.create(config.sessionDir), tools = createToolRegistry(env);
  tools.register({ name: "desktop_probe", description: "probe", schema: { type: "object", properties: {} },
    handler: async (_input, ctx) => { consent = await ctx.ask!("Autorizzi?", [COMPUTER_USE_CONSENT, "Nega"]); return { output: String(consent) }; } });
  const states: Record<string, unknown>[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    states.push(body.state);
    const answers: Record<string, unknown> = {};
    for (const [id, question] of Object.entries(body.questions) as [string, { type: string; criteria?: Record<string, string> }][]) {
      if (question.type === "noul") { answers[id] = { type: "noul", noul: 0.97 }; continue; }
      const labels = Object.keys(question.criteria!);
      const chosen = labels.includes("escalate") ? "escalate" : "deny";
      answers[id] = { type: "choice", choice: chosen, confidence: 0.9,
        probabilities: Object.fromEntries(labels.map(label => [label, label === chosen ? 0.9 : 0.1 / (labels.length - 1)])) };
    }
    return new Response(JSON.stringify({ model: "jev-1.13.0", answers }), { status: 200 });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  let asked = 0;
  await runTurn({ config, env, provider, session, tools, confirm: async () => true,
    ask: async () => { asked += 1; return COMPUTER_USE_CONSENT; } }, "open the browser", () => {}, new AbortController().signal);
  const focusCalls = states.filter(state => state["schema"] === "talos-fusion-focus-v1").length;
  assert.equal(focusCalls, 2, "two escalations end focus selection for the turn");

  const { runFusionTurn } = await import("../src/fusion/run.js");
  assert.equal(typeof runFusionTurn, "function");
  const deps = { config, env, provider, session, tools, confirm: async () => true, ask: async () => { asked += 1; return COMPUTER_USE_CONSENT; } };
  const probeProvider: Provider = { id: "demo", models: ["strong"], async complete(request) {
    return request.messages.some(message => JSON.stringify(message).includes("desktop_probe")) ? end("ok") : call("desktop_probe", {});
  } };
  asked = 0;
  await runTurn({ ...deps, provider: probeProvider, session: Session.create(config.sessionDir) }, "use the desktop", () => {}, new AbortController().signal);
  assert.equal(consent, "Nega");
  assert.equal(asked, 0);
});
