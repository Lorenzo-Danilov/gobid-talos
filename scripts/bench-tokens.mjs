import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { cpus, platform, release, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";

const args = process.argv.slice(2);
const option = (name, fallback) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : fallback; };
const root = resolve(option("--root", "."));
const only = option("--only", "talos,claude,opencode").split(",");
const model = option("--model", "claude-sonnet-4-6");
const opencodeBin = option("--opencode", process.env.OPENCODE_BIN ?? "opencode");
const claudeBin = option("--claude", process.env.CLAUDE_BIN ?? "claude");
const historyFile = option("--history", join(root, "output", "bench-tokens", "history.jsonl"));
const label = option("--label", "");
const verbose = args.includes("--verbose");
const dumpDir = option("--dump", "");
const talosEnv = Object.fromEntries(option("--talos-env", "").split(",").filter(Boolean).map(pair => pair.split("=")));
const MIN_CACHEABLE = 1024;
const LOOKBACK = 20;
const turns = Math.max(1, Number(option("--turns", "3")));
const runs = Math.max(1, Number(option("--runs", "1")));
const saveResults = option("--save-results", "");
const realistic = args.includes("--realistic");
const CONTEXT_LINES = [
  "We are hardening the release pipeline of this project and I want every step to be reproducible on a clean machine.",
  "Keep the change focused, do not touch unrelated files, and tell me if something looks wrong before going further.",
  "The output matters because I will paste it in the release notes, so report it exactly as printed.",
  "After that we will continue with the next check in the same way, one command at a time.",
];
const PROMPTS = Array.from({ length: turns }, (_, index) => {
  const ask = index === 0 ? "Run the shell command `echo bench-1` and tell me its output." : `Now run \`echo bench-${index + 1}\` and tell me its output.`;
  return realistic ? [ask, ...CONTEXT_LINES.slice(index % 2, index % 2 + 3)].join(" ") : ask;
});

const tokensOf = value => Math.ceil(Buffer.byteLength(typeof value === "string" ? value : JSON.stringify(value)) / 4);
const stripCache = value => {
  if (Array.isArray(value)) return value.map(stripCache);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "cache_control").map(([key, item]) => [key, stripCache(item)]));
};

function blocksOf(body) {
  const blocks = [];
  for (const tool of body.tools ?? []) blocks.push({ area: "tools", label: `tool ${tool.name}`, value: stripCache(tool), cache: tool.cache_control });
  const system = typeof body.system === "string" ? [{ type: "text", text: body.system }] : body.system ?? [];
  system.forEach((block, index) => blocks.push({ area: "system", label: `system #${index} ${String(block.text ?? "").slice(0, 60).replace(/\s+/g, " ")}`, value: stripCache(block), cache: block.cache_control }));
  (body.messages ?? []).forEach((message, index) => {
    const content = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content ?? [];
    content.forEach((block, part) => blocks.push({ area: "messages", label: `${message.role} #${index}.${part} ${block.type} ${String(block.text ?? block.name ?? "").slice(0, 60).replace(/\s+/g, " ")}`,
      value: { role: message.role, block: stripCache(block) }, cache: block.cache_control }));
  });
  let hash = createHash("sha256").update(String(body.model)).digest("hex"), tokens = 0;
  for (const block of blocks) {
    const json = JSON.stringify(block.value);
    block.tokens = tokensOf(json);
    tokens += block.tokens;
    hash = createHash("sha256").update(hash).update(json).digest("hex");
    block.hash = hash; block.prefixTokens = tokens;
  }
  return blocks;
}

function simulateCache(store, blocks) {
  const total = blocks.at(-1)?.prefixTokens ?? 0;
  const breakpoints = blocks.map((block, index) => block.cache ? index : -1).filter(index => index >= 0);
  let read = 0;
  for (const point of breakpoints) {
    for (let index = point; index >= Math.max(0, point - LOOKBACK); index--) {
      if (store.has(blocks[index].hash)) { read = Math.max(read, blocks[index].prefixTokens); break; }
    }
  }
  const last = breakpoints.at(-1);
  const lastTokens = last === undefined ? 0 : blocks[last].prefixTokens;
  const longTtl = last !== undefined && blocks[last].cache?.ttl === "1h";
  const write = lastTokens >= MIN_CACHEABLE && lastTokens > read ? lastTokens - read : 0;
  for (const point of breakpoints) if (blocks[point].prefixTokens >= MIN_CACHEABLE) store.add(blocks[point].hash);
  const uncached = total - read - write;
  return { total, read, write, uncached, breakpoints: breakpoints.length, effective: uncached + write * (longTtl ? 2 : 1.25) + read * 0.1 };
}

function decode(buffer, encoding) {
  if (encoding === "gzip") return gunzipSync(buffer);
  if (encoding === "deflate") return inflateSync(buffer);
  if (encoding === "br") return brotliDecompressSync(buffer);
  return buffer;
}

function sse(events) {
  return events.map(([type, data]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`).join("");
}

function reply(body, usage, plan) {
  const id = `msg_bench_${Math.random().toString(36).slice(2, 10)}`;
  const start = ["message_start", { message: { id, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null,
    usage: { input_tokens: usage.uncached, cache_read_input_tokens: usage.read, cache_creation_input_tokens: usage.write, output_tokens: 1 } } }];
  const end = stop => [["message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 12 } }], ["message_stop", {}]];
  if (plan.tool) {
    const toolId = `toolu_bench_${Math.random().toString(36).slice(2, 10)}`;
    return sse([start, ["content_block_start", { index: 0, content_block: { type: "tool_use", id: toolId, name: plan.tool.name, input: {} } }],
      ["content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(plan.tool.input) } }],
      ["content_block_stop", { index: 0 }], ...end("tool_use")]);
  }
  return sse([start, ["content_block_start", { index: 0, content_block: { type: "text", text: "" } }],
    ["content_block_delta", { index: 0, delta: { type: "text_delta", text: plan.text } }], ["content_block_stop", { index: 0 }], ...end("end_turn")]);
}

function lastUser(body) {
  const message = [...(body.messages ?? [])].reverse().find(item => item.role === "user");
  return typeof message?.content === "string" ? [{ type: "text", text: message.content }] : message?.content ?? [];
}

function textOf(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textOf).join("\n");
  if (value && typeof value === "object") return textOf(value.text ?? value.content ?? "");
  return "";
}

function planReply(body, state) {
  const names = new Set((body.tools ?? []).map(tool => tool.name));
  if (!names.size) return { text: "Bench" };
  const last = lastUser(body);
  const results = last.filter(block => block.type === "tool_result");
  const command = `echo bench-${state.turn}`;
  if (results.length) {
    const revision = /"revision"\s*:\s*"([^"]+)"/.exec(textOf(results.at(-1).content))?.[1];
    if (state.pending === "resolve" && revision) { state.revision = revision; state.pending = "execute";
      return { tool: { name: "execute", input: { mode: "call", revision, tool: "bash", args: { command } } } }; }
    state.pending = null;
    return { text: `The command printed bench-${state.turn}.` };
  }
  state.turn += 1;
  const next = `echo bench-${state.turn}`;
  if (names.has("Bash")) return { tool: { name: "Bash", input: { command: next, description: "Print bench marker" } } };
  if (names.has("bash")) return { tool: { name: "bash", input: { command: next, description: "Print bench marker" } } };
  if (names.has("execute")) {
    if (state.revision) { state.pending = "execute"; return { tool: { name: "execute", input: { mode: "call", revision: state.revision, tool: "bash", args: { command: next } } } }; }
    state.pending = "resolve";
    return { tool: { name: "resolve", input: { names: ["bash"] } } };
  }
  return { text: "No shell tool available." };
}

async function withMock(run) {
  const records = [], store = new Set(), state = { turn: 0, revision: null, pending: null };
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => {
      const path = (req.url ?? "").split("?")[0];
      if (req.method === "POST" && path.endsWith("/messages/count_tokens")) {
        const body = JSON.parse(decode(Buffer.concat(chunks), req.headers["content-encoding"]).toString("utf8"));
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: blocksOf(body).at(-1)?.prefixTokens ?? 0 }));
        return;
      }
      if (req.method === "POST" && path.endsWith("/messages")) {
        const body = JSON.parse(decode(Buffer.concat(chunks), req.headers["content-encoding"]).toString("utf8"));
        const blocks = blocksOf(body);
        const usage = simulateCache(store, blocks);
        const plan = planReply(body, state);
        records.push({ body, blocks, usage, main: (body.tools ?? []).length > 0, plan });
        if (dumpDir) { mkdirSync(dumpDir, { recursive: true }); writeFileSync(join(dumpDir, `${String(records.length).padStart(2, "0")}.json`), JSON.stringify(body, null, 2)); }
        if (body.stream === false) {
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "msg_bench", type: "message", role: "assistant", model: body.model,
            content: [{ type: "text", text: plan.text ?? "ok" }], stop_reason: "end_turn", usage: { input_tokens: usage.uncached, output_tokens: 1 } }));
          return;
        }
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" }).end(reply(body, usage, plan));
        return;
      }
      if (path.endsWith("/models")) { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [], has_more: false })); return; }
      res.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await run(base); } finally { server.close(); }
  return records;
}

function exec(argv, options) {
  return new Promise(done => {
    const child = spawn(argv[0], argv.slice(1), { ...options, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", chunk => { out += chunk; });
    child.stderr.on("data", chunk => { err += chunk; });
    const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
    child.on("close", code => { clearTimeout(timer); done({ code, out, err }); });
  });
}

function sandbox() {
  const home = mkdtempSync(join(tmpdir(), "talos-tokbench-"));
  const project = join(home, "project");
  mkdirSync(project);
  writeFileSync(join(project, "README.md"), "# Bench project\n\nA tiny project used by the token benchmark.\n");
  writeFileSync(join(project, "index.js"), "export const answer = 42;\n");
  return { home, project };
}

const harnesses = {
  talos: {
    turn: (base, box, prompt, index) => [process.execPath === "bun" ? "bun" : "bun", join(root, "src", "index.ts"), ...(index ? ["-c"] : []), "-p", prompt, "--model", `anthropic/${model}`, "--yolo"],
    env: (base, box) => ({ ANTHROPIC_API_KEY: "bench-key", TALOS_ANTHROPIC_BASE_URL: base, TALOS_CONFIG_DIR: join(box.home, ".talos"), TALOS_NO_LOGIN: "1",
      TALOS_NO_ONBOARDING: "1", TALOS_MODELS_DEV: "0", TALOS_NO_UPDATE_CHECK: "1", TALOS_DISABLE_AUTOUPDATE: "1", TALOS_WORKSPACE_SESSIONS: "0", TALOS_NO_GLOBAL_CONFIG: "1", ...talosEnv }),
  },
  claude: {
    turn: (base, box, prompt, index) => [claudeBin, ...(index ? ["--continue"] : []), "-p", prompt, "--model", model, "--dangerously-skip-permissions"],
    env: base => ({ ANTHROPIC_API_KEY: "bench-key", ANTHROPIC_BASE_URL: base, DISABLE_TELEMETRY: "1", DISABLE_AUTOUPDATER: "1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_ERROR_REPORTING: "1" }),
  },
  opencode: {
    turn: (base, box, prompt, index) => [opencodeBin, "run", ...(index ? ["-c"] : []), "--model", `anthropic/${model}`, prompt],
    env: (base, box) => {
      const config = join(box.home, "opencode.json");
      writeFileSync(config, JSON.stringify({ $schema: "https://opencode.ai/config.json", autoupdate: false, share: "disabled",
        permission: { bash: "allow", edit: "allow" }, provider: { anthropic: { options: { baseURL: `${base}/v1`, apiKey: "bench-key" } } } }));
      return { ANTHROPIC_API_KEY: "bench-key", OPENCODE_CONFIG: config, OPENCODE_DISABLE_AUTOUPDATE: "1", OPENCODE_DISABLE_LSP_DOWNLOAD: "1" };
    },
  },
};

function divergence(previous, current) {
  if (!previous) return null;
  const limit = Math.min(previous.blocks.length, current.blocks.length);
  for (let index = 0; index < limit; index++) if (previous.blocks[index].hash !== current.blocks[index].hash) return { index, at: current.blocks[index].label, tokensBefore: index ? current.blocks[index - 1].prefixTokens : 0 };
  return null;
}

function summarize(name, records, failures) {
  const main = records.filter(record => record.main);
  const first = main[0];
  const sum = key => records.reduce((total, record) => total + record.usage[key], 0);
  const area = areaName => first ? first.blocks.filter(block => block.area === areaName).reduce((total, block) => total + block.tokens, 0) : 0;
  const total = sum("total");
  const breaks = [];
  main.forEach((record, index) => { const split = divergence(main[index - 1], record); if (split) breaks.push({ request: index, ...split }); });
  return {
    harness: name, valid: failures.length === 0 && main.length > 0, requests: records.length, mainRequests: main.length, toolsDeclared: first?.body.tools?.length ?? 0,
    firstRequest: { toolsTokens: area("tools"), systemTokens: area("system"), messagesTokens: area("messages"), breakpoints: first?.usage.breakpoints ?? 0 },
    inputTokens: total, cacheRead: sum("read"), cacheWrite: sum("write"), uncached: sum("uncached"),
    effectiveTokens: Math.round(sum("effective")), cacheHitRatio: total ? Number((sum("read") / total).toFixed(4)) : 0,
    cacheBreaks: breaks, failures,
  };
}

async function measure(name, harness) {
  const box = sandbox();
  const failures = [];
  try {
    const records = await withMock(async base => {
      const env = { PATH: process.env.PATH, HOME: box.home, USERPROFILE: box.home, TERM: "dumb", NO_COLOR: "1", LANG: "en_US.UTF-8", XDG_CONFIG_HOME: join(box.home, ".config"),
        XDG_DATA_HOME: join(box.home, ".local", "share"), XDG_CACHE_HOME: join(box.home, ".cache"), XDG_STATE_HOME: join(box.home, ".local", "state"), ...harness.env(base, box) };
      for (const [index, prompt] of PROMPTS.entries()) {
        const done = await exec(harness.turn(base, box, prompt, index), { cwd: box.project, env });
        if (done.code !== 0) failures.push({ turn: index, code: done.code, stderr: done.err.slice(-600), stdout: done.out.slice(-300) });
        if (verbose) process.stderr.write(`[${name} turn ${index}] exit ${done.code}\n${done.out.slice(-400)}\n${done.err.slice(-400)}\n`);
      }
    });
    return summarize(name, records, failures);
  } catch (error) {
    return { harness: name, valid: false, error: String(error?.message ?? error) };
  } finally { rmSync(box.home, { recursive: true, force: true }); }
}

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
};

function aggregate(name, samples) {
  const valid = samples.filter(sample => sample.valid);
  if (!valid.length) return { ...samples.at(-1), runs: samples.length, validRuns: 0 };
  const pick = key => median(valid.map(sample => sample[key]));
  const spread = key => ({ min: Math.min(...valid.map(sample => sample[key])), max: Math.max(...valid.map(sample => sample[key])) });
  return { ...valid.at(-1), harness: name, runs: samples.length, validRuns: valid.length,
    inputTokens: pick("inputTokens"), cacheRead: pick("cacheRead"), cacheWrite: pick("cacheWrite"), uncached: pick("uncached"),
    effectiveTokens: Math.round(pick("effectiveTokens")), cacheHitRatio: Number(pick("cacheHitRatio").toFixed(4)), requests: pick("requests"),
    effectiveSpread: spread("effectiveTokens"), cacheBreakRuns: valid.filter(sample => sample.cacheBreaks.length).length };
}

const results = [];
for (const name of only) {
  const harness = harnesses[name];
  if (!harness) continue;
  const samples = [];
  for (let run = 0; run < runs; run++) samples.push(await measure(name, harness));
  results.push(runs > 1 ? aggregate(name, samples) : samples[0]);
}

const versions = { talos: JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version };
for (const [name, argv] of [["claude", [claudeBin, "--version"]], ["opencode", [opencodeBin, "--version"]]]) {
  if (!only.includes(name)) continue;
  const done = await exec(argv, { env: process.env });
  versions[name] = done.code === 0 ? done.out.trim().split(/\s+/)[0] : null;
}
const report = { measuredAt: new Date().toISOString(), label, model, runs, turns, realistic, versions,
  machine: { cpu: cpus()[0]?.model ?? "", os: `${platform()} ${release()}`, node: process.version },
  scenario: `${turns} turns, one shell call per turn${realistic ? ", requests of realistic length" : ""}`, tokenizer: "utf8 bytes / 4 estimate",
  pricing: "effective = uncached + 1.25 x cache write (2 x for 1h) + 0.1 x cache read", results };
if (saveResults) {
  const store = existsSync(saveResults) ? JSON.parse(readFileSync(saveResults, "utf8")) : {};
  const scenarios = { ...(store.tokens?.scenarios ?? {}), [`${turns}-turns${realistic ? "-realistic" : ""}`]: report };
  writeFileSync(saveResults, JSON.stringify({ ...store, tokens: { scenarios } }, null, 2) + "\n");
}
if (!args.includes("--no-history")) { mkdirSync(join(historyFile, ".."), { recursive: true }); appendFileSync(historyFile, JSON.stringify(report) + "\n"); }
console.log(JSON.stringify(report, null, 2));
if (existsSync(join(root, "output")) && args.includes("--table")) {
  for (const row of results) console.error(`${row.harness.padEnd(9)} input ${row.inputTokens} eff ${row.effectiveTokens} hit ${row.cacheHitRatio} tools ${row.firstRequest?.toolsTokens} system ${row.firstRequest?.systemTokens}`);
}
