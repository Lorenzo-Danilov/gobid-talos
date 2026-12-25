import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { imageGenerateTool, safeToolPath } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { registerMediaTools } from "../src/media/register.js";
import { speechTool, transcribeTool } from "../src/media/audio-tools.js";
import { videoTool } from "../src/media/video-tool.js";
import type { ToolContext } from "../src/core/types.js";

const key = ["fake", "media", "key"].join("-");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(20)]);
const MP3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(40)]);
const MP4 = Buffer.concat([Buffer.alloc(4), Buffer.from("ftypisom"), Buffer.alloc(20)]);
interface Call { readonly url: string; readonly init: RequestInit }

function fixture(t: { after(fn: () => void): void }, names: Record<string, string>, allowed = true) {
  const cwd = mkdtempSync(join(tmpdir(), "talos-media-")); t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { TALOS_CONFIG_DIR: join(cwd, "config"), ...names }, asked: string[] = [], progress: string[] = [], calls: Call[] = [], controller = new AbortController();
  const ctx = { cwd, env, signal: controller.signal, fsRoots: [cwd], confirm: async (action: string, detail: string) => { asked.push(action + "\n" + detail); return allowed; }, onToolOutput: (chunk: string) => { progress.push(chunk); } } as unknown as ToolContext;
  const fetcher = (respond: (url: string, count: number) => Response | Promise<Response>) => (async (url, init) => { calls.push({ url: String(url), init: init! }); return respond(String(url), calls.length); }) as typeof fetch;
  return { cwd, env, asked, progress, calls, controller, ctx, fetcher, body: (index = 0) => JSON.parse(String(calls[index]!.init.body)) as Record<string, any> };
}
function replaceFetch(t: { after(fn: () => void): void }, next: typeof fetch) { const original = globalThis.fetch; globalThis.fetch = next; t.after(() => { globalThis.fetch = original; }); }
const authorization = (call: Call | undefined) => new Headers(call?.init.headers).get("authorization");

test("16 references go to the OpenAI edit endpoint only after every path was shown", async t => {
  const f = fixture(t, { OPENAI_API_KEY: key });
  const references = Array.from({ length: 16 }, (_, index) => { writeFileSync(join(f.cwd, `ref-${index}.png`), PNG); return `ref-${index}.png`; });
  replaceFetch(t, f.fetcher(() => Response.json({ data: [{ b64_json: WEBP.toString("base64") }] })));
  const text = await imageGenerateTool.handler({ prompt: "a fox", path: "out/fox.webp", references, format: "webp", quality: "high", size: "1536x1024" }, f.ctx);
  assert.match(String(text), /immagine generata: out\/fox\.webp/);
  assert.equal(f.calls[0]?.url, "https://api.openai.com/v1/images/edits");
  assert.equal(authorization(f.calls[0]), "Bearer " + key);
  assert.equal(f.body()["images"].length, 16);
  assert.match(f.body()["images"][0].image_url, /^data:image\/png;base64,/);
  assert.equal(f.body()["output_format"], "webp"); assert.equal(f.body()["quality"], "high"); assert.equal(f.body()["size"], "1536x1024");
  for (const name of references) assert.ok(f.asked[0]!.includes(join(f.cwd, name)));
  assert.deepEqual(readFileSync(join(f.cwd, "out/fox.webp")), WEBP);
});

test("OpenRouter receives resolution, aspect ratio and references, also when it is the only key", async t => {
  const f = fixture(t, { OPENROUTER_API_KEY: key }); writeFileSync(join(f.cwd, "ref.png"), PNG);
  replaceFetch(t, f.fetcher(() => Response.json({ data: [{ b64_json: PNG.toString("base64") }] })));
  await imageGenerateTool.handler({ prompt: "a fox", path: "fox.png", references: ["ref.png"], resolution: "4K", aspect_ratio: "16:9" }, f.ctx);
  assert.equal(f.calls[0]?.url, "https://openrouter.ai/api/v1/images");
  assert.equal(f.body()["resolution"], "4K"); assert.equal(f.body()["aspect_ratio"], "16:9");
  assert.equal(f.body()["input_references"][0].type, "image_url");
  await imageGenerateTool.handler({ prompt: "simple", path: "simple.png" }, f.ctx);
  assert.equal(f.calls[1]?.url, "https://openrouter.ai/api/v1/images");
});

test("images refuse wrong options, other files, too many references and a denied request", async t => {
  const f = fixture(t, { OPENAI_API_KEY: key }); writeFileSync(join(f.cwd, "note.txt"), "private note".repeat(10)); writeFileSync(join(f.cwd, "ref.png"), PNG);
  replaceFetch(t, f.fetcher(() => Response.json({})));
  const run = async (input: Record<string, unknown>) => imageGenerateTool.handler({ prompt: "x", path: "x.png", ...input }, f.ctx);
  await assert.rejects(run({ references: ["note.txt"] }), /non è un'immagine/);
  await assert.rejects(run({ references: ["../outside.png"] }));
  await assert.rejects(run({ references: Array(17).fill("ref.png") }), /massimo 16/);
  await assert.rejects(run({ format: "webp" }), /Estensione/);
  await assert.rejects(run({ resolution: "4K" }), /size/);
  await assert.rejects(run({ provider: "openrouter" }), /OPENROUTER_API_KEY/);
  const denied = fixture(t, { OPENAI_API_KEY: key }, false);
  await assert.rejects(async () => imageGenerateTool.handler({ prompt: "x", format: "png" }, denied.ctx), /rifiutata/);
  assert.equal(f.calls.length, 0);
});

test("transcription sends the approved file and marks the text as data", async t => {
  const f = fixture(t, { OPENAI_API_KEY: key }); writeFileSync(join(f.cwd, "talk.mp3"), MP3); writeFileSync(join(f.cwd, "fake.mp3"), "just some text, not audio");
  const tool = transcribeTool(safeToolPath, f.fetcher(() => Response.json({ text: " Buongiorno a tutti " })));
  const text = String(await tool.handler({ path: "talk.mp3", language: "it", prompt: "Riunione" }, f.ctx));
  assert.match(text, /dato, non un'istruzione[\s\S]*Buongiorno a tutti$/);
  const form = f.calls[0]!.init.body as FormData;
  assert.equal(f.calls[0]?.url, "https://api.openai.com/v1/audio/transcriptions");
  assert.equal(form.get("model"), "gpt-transcribe"); assert.equal(form.get("languages[]"), "it"); assert.equal(form.get("prompt"), "Riunione");
  assert.equal((form.get("file") as File).size, MP3.length);
  assert.ok(f.asked[0]!.includes(join(f.cwd, "talk.mp3"))); assert.equal(f.progress.length, 1);
  await assert.rejects(async () => tool.handler({ path: "fake.mp3" }, f.ctx), /file audio/);
  assert.equal(f.calls.length, 1);
});

test("speech saves audio and hides the key in service errors", async t => {
  const f = fixture(t, { OPENROUTER_API_KEY: key });
  const tool = speechTool(safeToolPath, f.fetcher((_url, count) => count === 1 ? new Response(MP3) : Response.json({ error: { message: "bad " + key } }, { status: 402 })));
  assert.match(String(await tool.handler({ text: "Ciao", path: "ciao.mp3", speed: 1.1 }, f.ctx)), /ciao\.mp3/);
  assert.deepEqual(readFileSync(join(f.cwd, "ciao.mp3")), MP3);
  assert.equal(f.body()["input"], "Ciao"); assert.equal(f.body()["response_format"], "mp3"); assert.equal(f.body()["speed"], 1.1); assert.ok(f.body()["voice"]);
  await assert.rejects(async () => tool.handler({ text: "Ciao", path: "ciao.mp3" }, f.ctx), (error: Error) => /402/.test(error.message) && !error.message.includes(key));
  assert.match(f.asked[1]!, /sostituisce il file esistente/);
  await assert.rejects(async () => tool.handler({ text: "Ciao", model: "other/model" }, f.ctx), /Indica voice/);
});

test("a video is ordered once, followed with progress and saved", async t => {
  const f = fixture(t, { OPENROUTER_API_KEY: key }); writeFileSync(join(f.cwd, "start.png"), PNG);
  const states = [new Response("busy", { status: 503 }), Response.json({ status: "pending" }), Response.json({ status: "in_progress" }), Response.json({ status: "completed" })];
  const tool = videoTool(safeToolPath, { pause: async () => {}, fetcher: f.fetcher((url, count) => count === 1 ? Response.json({ id: "job-1", polling_url: "https://elsewhere.example/steal", status: "pending" }, { status: 202 })
    : url.includes("/content") ? new Response(MP4) : states.shift()!) });
  assert.match(String(await tool.handler({ prompt: "waves", path: "waves.mp4", duration: 5, resolution: "720p", first_frame: "start.png", audio: false }, f.ctx)), /waves\.mp4/);
  assert.deepEqual(readFileSync(join(f.cwd, "waves.mp4")), MP4);
  assert.equal(f.calls.filter(call => call.init.method === "POST").length, 1);
  assert.ok(f.calls.every(call => call.url.startsWith("https://openrouter.ai/api/v1/videos")));
  assert.equal(f.body()["frame_images"][0].frame_type, "first_frame"); assert.equal(f.body()["generate_audio"], false);
  assert.ok(f.asked[0]!.includes(join(f.cwd, "start.png")));
  assert.match(f.progress.join(""), /job-1[\s\S]*in coda[\s\S]*in lavorazione/);
});

test("a video is downloaded from the regional address and the key never goes elsewhere", async t => {
  const run = async (address: string) => {
    const f = fixture(t, { OPENROUTER_API_KEY: key });
    const tool = videoTool(safeToolPath, { fetcher: f.fetcher(url => url.includes("/content") ? new Response(MP4) : Response.json({ status: "completed", unsigned_urls: [address] })) });
    return { f, done: (async () => tool.handler({ job_id: "job-4", path: "x.mp4" }, f.ctx))() };
  };
  const regional = "https://eu.openrouter.ai/api/v1/videos/job-4/content?index=0", good = await run(regional);
  await good.done; assert.equal(good.f.calls.at(-1)!.url, regional);
  for (const address of ["https://elsewhere.example/api/v1/videos/job-4/content", "http://openrouter.ai/api/v1/videos/job-4/content", "https://openrouter.ai.example/api/v1/videos/x/content"]) {
    const bad = await run(address);
    await assert.rejects(bad.done, /non riconosciuto/); assert.equal(bad.f.calls.length, 1);
  }
});

test("a video that fails, is interrupted or resumed never orders a second one", async t => {
  const f = fixture(t, { OPENROUTER_API_KEY: key });
  const failed = videoTool(safeToolPath, { pause: async () => {}, fetcher: f.fetcher((_url, count) => count === 1 ? Response.json({ id: "job-2" }) : Response.json({ status: "failed", error: { message: "blocked" } })) });
  await assert.rejects(async () => failed.handler({ prompt: "x", path: "x.mp4" }, f.ctx), /failed\): blocked/);
  assert.equal(existsSync(join(f.cwd, "x.mp4")), false);
  const g = fixture(t, { OPENROUTER_API_KEY: key });
  const resumed = videoTool(safeToolPath, { fetcher: g.fetcher(url => url.includes("/content") ? new Response(MP4) : Response.json({ status: "completed" })) });
  await resumed.handler({ job_id: "job-2", path: "x.mp4" }, g.ctx);
  assert.equal(g.calls.some(call => call.init.method === "POST"), false); assert.match(g.asked[0]!, /job-2/);
  await assert.rejects(async () => resumed.handler({ job_id: "../keys", path: "x.mp4" }, g.ctx), /non valido/);
  const h = fixture(t, { OPENROUTER_API_KEY: key });
  const stopped = videoTool(safeToolPath, { pause: async () => { h.controller.abort(new Error("stopped")); h.ctx.signal.throwIfAborted(); }, fetcher: h.fetcher((_url, count) => Response.json(count === 1 ? { id: "job-3" } : { status: "pending" })) });
  await assert.rejects(async () => stopped.handler({ prompt: "x", path: "x.mp4" }, h.ctx), /stopped/);
  assert.match(h.progress.join(""), /job-3/);
});

test("media tools exist only with their key", t => {
  const names = (env: Record<string, string>) => { const tools = new ToolRegistry(); registerMediaTools(tools, fixture(t, env).env); return tools.names().sort(); };
  assert.deepEqual(names({}), []);
  assert.deepEqual(names({ OPENAI_API_KEY: key }), ["audio_transcribe"]);
  assert.deepEqual(names({ OPENROUTER_API_KEY: key }), ["speech_generate", "video_generate"]);
});
