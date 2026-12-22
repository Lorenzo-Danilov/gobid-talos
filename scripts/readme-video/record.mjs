import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync, brotliDecompressSync, inflateSync } from "node:zlib";
import { standaloneRows } from "./render.mjs";

const sleep = ms => new Promise(done => setTimeout(done, ms));
const LOCALES = { en: "en_US.UTF-8", it: "it_IT.UTF-8", es: "es_ES.UTF-8", de: "de_DE.UTF-8" };

function decode(buffer, encoding) {
  if (encoding === "gzip") return gunzipSync(buffer);
  if (encoding === "deflate") return inflateSync(buffer);
  if (encoding === "br") return brotliDecompressSync(buffer);
  return buffer;
}

export function textOf(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(textOf).join("\n");
  if (value && typeof value === "object") return textOf(value.text ?? value.content ?? "");
  return "";
}

export function conversationKey(body) {
  const first = (body.messages ?? []).find(message => message.role === "user");
  return textOf(first?.content ?? "");
}

export function latestRevision(body, fallback) {
  let found = fallback;
  for (const message of body.messages ?? []) {
    if (message.role !== "user" || !Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (block.type !== "tool_result") continue;
      const match = /"revision"\s*:\s*"([^"]+)"/.exec(textOf(block.content));
      if (match) found = match[1];
    }
  }
  return found;
}

export function substitute(value, revision) {
  if (typeof value === "string") return value === "$REV" ? revision : value;
  if (Array.isArray(value)) return value.map(item => substitute(item, revision));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, substitute(item, revision)]));
  return value;
}

export function createDirector(scripts, fallbackTitle) {
  const cursors = new Map();
  let revision = "";
  return body => {
    if (!(body.tools ?? []).length) return { text: fallbackTitle };
    const key = conversationKey(body);
    const index = scripts.findIndex(script => !script.when || script.when.test(key));
    if (index < 0) return { text: "" };
    const results = (body.messages ?? []).at(-1)?.content;
    const answered = Array.isArray(results) && results.some(block => block.type === "tool_result");
    const id = `${index}:${key}`;
    const position = cursors.get(id) ?? 0;
    if (position && !answered && scripts[index].restart) cursors.set(id, 0);
    const step = scripts[index].replies[cursors.get(id) ?? 0];
    cursors.set(id, (cursors.get(id) ?? 0) + 1);
    revision = latestRevision(body, revision);
    if (!step) return { text: "" };
    return substitute(typeof step === "function" ? step(body) : step, revision);
  };
}

function event(type, data) {
  return `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
}

async function stream(res, body, step) {
  const id = `msg_readme_${Math.random().toString(36).slice(2, 10)}`;
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  res.write(event("message_start", { message: { id, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null,
    usage: { input_tokens: 2400, cache_read_input_tokens: 18500, cache_creation_input_tokens: 0, output_tokens: 1 } } }));
  await sleep(step.think ?? 700);
  let index = 0;
  if (step.reasoning) {
    res.write(event("content_block_start", { index, content_block: { type: "thinking", thinking: "" } }));
    for (const piece of step.reasoning.match(/\S+\s*|\s+/g) ?? []) {
      res.write(event("content_block_delta", { index, delta: { type: "thinking_delta", thinking: piece } }));
      await sleep(step.pace ?? 45);
    }
    res.write(event("content_block_delta", { index, delta: { type: "signature_delta", signature: "readme" } }));
    res.write(event("content_block_stop", { index }));
    index++;
  }
  if (step.text) {
    res.write(event("content_block_start", { index, content_block: { type: "text", text: "" } }));
    for (const piece of step.text.match(/\S+\s*|\s+/g) ?? []) {
      res.write(event("content_block_delta", { index, delta: { type: "text_delta", text: piece } }));
      await sleep(step.pace ?? 45);
    }
    res.write(event("content_block_stop", { index }));
    index++;
  }
  const tools = step.tools ?? (step.tool ? [step.tool] : []);
  for (const tool of tools) {
    const toolId = `toolu_readme_${Math.random().toString(36).slice(2, 10)}`;
    res.write(event("content_block_start", { index, content_block: { type: "tool_use", id: toolId, name: tool.name, input: {} } }));
    res.write(event("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(tool.input) } }));
    res.write(event("content_block_stop", { index }));
    index++;
  }
  res.write(event("message_delta", { delta: { stop_reason: tools.length ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 180 } }));
  res.end(event("message_stop", {}));
}

export async function mockModel(director) {
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => {
      const path = (req.url ?? "").split("?")[0];
      if (req.method !== "POST" || !path.endsWith("/messages") && !path.endsWith("/count_tokens")) {
        res.writeHead(200, { "content-type": "application/json" }).end(path.endsWith("/models") ? JSON.stringify({ data: [], has_more: false }) : "{}");
        return;
      }
      const body = JSON.parse(decode(Buffer.concat(chunks), req.headers["content-encoding"]).toString("utf8"));
      if (path.endsWith("/count_tokens")) { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 20900 })); return; }
      const step = director(body);
      if (body.stream === false) {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "msg_readme", type: "message", role: "assistant", model: body.model,
          content: [{ type: "text", text: step.text ?? "" }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 1 } }));
        return;
      }
      void stream(res, body, step).catch(() => res.destroy());
    });
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(done => server.close(() => done())) };
}

function run(file, args) {
  return new Promise((done, fail) => execFile(file, args, { maxBuffer: 16 << 20 }, (error, stdout) => error ? fail(error) : done(stdout)));
}

export function tmuxKeys(step) {
  if (step.type !== undefined) return [["-l", step.type]];
  return [[step.key]];
}

export async function record(scenario, lang, { root, talos }) {
  const box = mkdtempSync(join(tmpdir(), "talos-readme-"));
  const home = join(box, "home"), project = join(home, scenario.folder ?? "shop");
  mkdirSync(home, { recursive: true });
  for (const [name, content] of Object.entries(scenario.files?.(lang) ?? {})) {
    mkdirSync(dirname(join(project, name)), { recursive: true });
    writeFileSync(join(project, name), content);
    if (name.endsWith(".sh")) chmodSync(join(project, name), 0o755);
  }
  mkdirSync(project, { recursive: true });
  await run("git", ["-C", project, "init", "-q", "-b", "main"]);
  await run("git", ["-C", project, "-c", "user.name=Demo", "-c", "user.email=demo@example.com", "add", "-A"]);
  await run("git", ["-C", project, "-c", "user.name=Demo", "-c", "user.email=demo@example.com", "commit", "-qm", "init", "--allow-empty"]);
  const model = await mockModel(createDirector(scenario.scripts(lang), scenario.title?.[lang] ?? "Demo"));
  const env = { PATH: process.env.PATH, HOME: home, TERM: "xterm-256color", COLORTERM: "truecolor", LANG: LOCALES[lang], LC_ALL: LOCALES[lang],
    ANTHROPIC_API_KEY: "readme-demo", TALOS_ANTHROPIC_BASE_URL: model.base, TALOS_CONFIG_DIR: join(home, ".talos"), TALOS_NO_LOGIN: "1",
    TALOS_NO_ONBOARDING: "1", TALOS_MODELS_DEV: "0", TALOS_NO_UPDATE_CHECK: "1", TALOS_DISABLE_AUTOUPDATE: "1", TALOS_WORKSPACE_SESSIONS: "0",
    TALOS_NO_GLOBAL_CONFIG: "1", GIT_AUTHOR_NAME: "Demo", GIT_AUTHOR_EMAIL: "demo@example.com", GIT_COMMITTER_NAME: "Demo", GIT_COMMITTER_EMAIL: "demo@example.com",
    ...scenario.env };
  const quote = value => `'${String(value).replace(/'/g, `'\\''`)}'`;
  const launcher = join(box, "launch.sh");
  writeFileSync(launcher, `cd ${quote(project)} && exec env -i ${Object.entries(env).map(([key, value]) => `${key}=${quote(value)}`).join(" ")} ${talos.map(quote).join(" ")} ${(scenario.args ?? []).map(quote).join(" ")}\n`);
  const config = join(box, "tmux.conf");
  writeFileSync(config, "set -g status off\nset -g default-terminal tmux-256color\nset -as terminal-features ',*:RGB'\nset -g escape-time 0\n");
  const socket = `talos-readme-${process.pid}-${Date.now()}`;
  const tmux = (...args) => run("tmux", ["-L", socket, ...args]);
  const frames = [];
  let capturing = true, started = 0, screen = "";
  try {
    await tmux("-f", config, "new-session", "-d", "-x", String(scenario.cols), "-y", String(scenario.rows), "-s", "rec", `sh ${quote(launcher)}; sleep 600`);
    const capture = async () => {
      while (capturing) {
        const at = Date.now();
        try {
          const [lines, cursor] = await Promise.all([tmux("capture-pane", "-p", "-e", "-N", "-t", "rec"),
            tmux("display", "-p", "-t", "rec", "#{cursor_x} #{cursor_y} #{cursor_flag}")]);
          const [x, y, visible] = cursor.trim().split(" ").map(Number);
          const rows = standaloneRows(lines.replace(/\n$/, "").split("\n").slice(0, scenario.rows));
          screen = rows.map(row => row.replace(/\x1b\[[0-9;:]*m|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")).join("\n");
          const previous = frames.at(-1);
          const frame = { t: at, lines: rows, cursor: { x, y, visible: visible === 1 } };
          if (!started && screen.trim()) started = at;
          if (started && (!previous || JSON.stringify(previous.lines) !== JSON.stringify(rows) || JSON.stringify(previous.cursor) !== JSON.stringify(frame.cursor))) frames.push(frame);
        } catch {}
        await sleep(Math.max(10, 70 - (Date.now() - at)));
      }
    };
    const loop = capture();
    const waitFor = async (pattern, timeout = 20000) => {
      const end = Date.now() + timeout;
      while (!pattern.test(screen)) {
        if (Date.now() > end) throw new Error(`${scenario.name}.${lang}: timeout waiting for ${pattern}\n${screen}`);
        await sleep(60);
      }
    };
    for (const step of scenario.steps(lang)) {
      if (step.until) await waitFor(step.until, step.timeout);
      else if (step.wait) await sleep(step.wait);
      else if (step.type !== undefined) {
        for (const char of step.type) { await tmux("send-keys", "-t", "rec", "-l", char); await sleep(step.pace ?? 38 + Math.random() * 40); }
      } else if (step.key) { await tmux("send-keys", "-t", "rec", step.key); await sleep(step.pause ?? 120); }
    }
    capturing = false;
    await loop;
  } finally {
    capturing = false;
    await tmux("kill-server").catch(() => {});
    await model.close();
    rmSync(box, { recursive: true, force: true });
  }
  const first = frames[0]?.t ?? 0;
  return { name: scenario.name, lang, cols: scenario.cols, rows: scenario.rows, frames: frames.map(frame => ({ ...frame, t: frame.t - first })) };
}
