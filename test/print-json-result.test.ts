import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { printResult } from "../src/core/print-result.js";
import type { SessionNode } from "../src/core/session.js";
import type { Message } from "../src/core/types.js";

const node = (id: string, role: Message["role"], text: string, extra: Partial<Message> = {}): SessionNode => ({ id, parentId: null, ts: Number(id), message: { role, content: [{ type: "text", text }], ...extra } });

test("raccoglie le risposte dei turni precedenti e quella attuale", () => {
  const nodes = [node("1", "user", "prima"), node("2", "assistant", "uno"), node("3", "user", "contesto", { isMeta: true }), node("4", "assistant", "due"),
    node("5", "user", "seconda"), node("6", "assistant", "tre"), node("7", "user", "terza"), node("8", "assistant", "quattro")];
  const session = { id: "s", nodeChain: () => nodes };
  assert.deepEqual(printResult(session, new Set(["1", "2", "3", "4", "5", "6"]), true),
    { type: "result", sessionId: "s", ok: true, text: "quattro", previous: [{ at: 4, text: "uno\n\ndue" }, { at: 6, text: "tre" }], previousOmitted: 0 });
  const many = Array.from({ length: 60 }, (_, i) => [node(String(i * 2 + 1), "user", "d"), node(String(i * 2 + 2), "assistant", "r" + i)]).flat();
  const long = printResult({ id: "s", nodeChain: () => many }, new Set(many.map((row) => row.id)), false);
  assert.equal(long.previous.length, 50);
  assert.equal(long.previousOmitted, 10);
  assert.equal(long.previous.at(-1)!.text, "r59");
});

async function cli(t: { after(fn: () => void): void }, usage?: Record<string, number>) {
  const root = mkdtempSync(join(tmpdir(), "talos-print-")), cwd = join(root, "progetto"), config = join(root, "config");
  mkdirSync(join(root, ".talos", "skills", "prova"), { recursive: true });
  mkdirSync(join(root, ".talos", "skills", "rotta"), { recursive: true });
  mkdirSync(cwd); mkdirSync(config);
  writeFileSync(join(root, ".talos", "skills", "prova", "SKILL.md"), "---\nname: prova\ndescription: Skill di prova\n---\nRispondi e basta.\n");
  writeFileSync(join(root, ".talos", "skills", "rotta", "SKILL.md"), "---\nname: rotta\ndescription: Skill rotta\n---\n!`exit 3`\n");
  let requests = 0;
  const server = createServer((request, response) => {
    if (request.method !== "POST") { response.setHeader("content-type", "application/json"); response.end(JSON.stringify({ data: [{ id: "finto" }], models: [] })); return; }
    request.resume();
    request.on("end", () => {
      requests += 1;
      response.setHeader("content-type", "text/event-stream");
      response.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { role: "assistant", content: "risposta " + requests }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], ...(usage ? { usage } : {}) })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => { server.close(); rmSync(root, { recursive: true, force: true }); });
  const env = { PATH: process.env["PATH"], HOME: root, USERPROFILE: root, TALOS_CONFIG_DIR: config, TALOS_NO_GLOBAL_CONFIG: "1", TALOS_MODELS_DEV: "0", TALOS_LANGUAGE: "it", TALOS_CTX_LEARN: "0",
    TALOS_AUTO_TITLE: "0", TALOS_COMPUTER_USE: "0", TALOS_DISABLE_CLI_MODELS: "1", TALOS_OLLAMA_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, TALOS_CUSTOM_MODELS: "ollama:finto" };
  const run = (...args: string[]) => new Promise<{ code: number | null; out: string; err: string }>((done) => {
    const child = spawn("bun", [resolve("src/index.ts"), "--model", "ollama/finto", ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", (chunk) => { out += chunk; }); child.stderr.on("data", (chunk) => { err += chunk; });
    child.on("close", (code) => done({ code, out, err }));
  });
  return { run, requests: () => requests };
}

const events = (out: string) => out.trim().split("\n").map((line) => JSON.parse(line) as Record<string, any>);

test("talos -p --json chiude con le risposte di tutti i turni", { timeout: 120_000 }, async (t) => {
  const f = await cli(t);
  const first = await f.run("-p", "ciao", "--json");
  assert.equal(first.code, 0, first.err);
  const firstEvents = events(first.out);
  assert.equal(firstEvents.at(-2)!["type"], "done", "gli eventi di prima restano uguali e nello stesso ordine");
  assert.deepEqual({ ...firstEvents.at(-1)!, sessionId: "" }, { type: "result", sessionId: "", ok: true, text: "risposta 1", previous: [], previousOmitted: 0 });
  const second = events((await f.run("-c", "-p", "ancora", "--json")).out).at(-1)!;
  assert.equal(second["sessionId"], firstEvents.at(-1)!["sessionId"]);
  assert.equal(second["text"], "risposta 2");
  assert.deepEqual(second["previous"].map((row: { text: string }) => row.text), ["risposta 1"]);
});

test("l'avviso prima del tetto esce su stderr e non sporca il JSON", { timeout: 120_000 }, async (t) => {
  const f = await cli(t, { prompt_tokens: 70, completion_tokens: 5, total_tokens: 75 });
  const json = await f.run("-p", "ciao", "--json", "--max-tokens", "100");
  assert.equal(json.code, 0, json.err);
  assert.equal(json.err.split("Sei al 75% dei token: 75 su 100").length, 2, json.err);
  assert.equal(events(json.out).some((event) => event["type"] === "budget_warning"), false);
  assert.equal(events(json.out).at(-1)!["ok"], true);
  const plain = await f.run("-p", "ciao", "--max-tokens", "100");
  assert.equal(plain.out.trim(), "risposta 2");
  assert.match(plain.err, /Sei al 75% dei token/);
});

test("talos -p con una skill che non parte termina con errore senza chiamare il modello", { timeout: 120_000 }, async (t) => {
  const f = await cli(t);
  const missing = await f.run("-p", "/skill:inesistente fai qualcosa");
  assert.equal(missing.code, 1);
  assert.match(missing.err, /Skill non trovata: inesistente/);
  assert.equal(missing.out, "");
  const json = await f.run("-p", "/skill:inesistente", "--json");
  assert.equal(json.code, 1);
  assert.deepEqual(events(json.out), [{ type: "error", message: "Skill non trovata: inesistente" }]);
  const broken = await f.run("-p", "/skill:rotta");
  assert.equal(broken.code, 1, broken.err);
  assert.match(broken.err, /Errore: /);
  assert.ok(!broken.err.includes("imprevisto"));
  assert.equal(f.requests(), 0);
  const good = await f.run("-p", "/skill:prova");
  assert.equal(good.code, 0, good.err);
  assert.equal(good.out.trim(), "risposta 1");
});
