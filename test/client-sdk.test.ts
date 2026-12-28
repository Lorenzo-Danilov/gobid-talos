import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { App, Talos, TalosError, ask, type LangGraphLike, type TalosOptions } from "../src/client/index.js";
import type { IntegrationRun } from "../src/integrations/runs.js";

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const CARD = { type: "object", properties: { bene: { type: "string" }, prezzo: { type: "number" } }, required: ["bene", "prezzo"], additionalProperties: false };
const structured = (messages: string): string => messages.includes("sempre sbagliato") || !messages.includes("non rispetta lo schema") ? '{"bene":"trattore"}' : '{"bene":"trattore","prezzo":1200}';

async function fixture(t: TestContext) {
  const asked: string[] = [], root = mkdtempSync(join(tmpdir(), "talos-client-")), target = join(root, "scritto.txt");
  const model = createServer((req, res) => {
    let body = "";
    req.on("data", chunk => { body += chunk; }).on("end", () => {
      if (!req.url?.endsWith("/chat/completions")) { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ data: [{ id: "prova" }] })); return; }
      const messages = JSON.stringify(JSON.parse(body).messages), wants = messages.includes("scrivi il file") && !messages.includes('"role":"tool"');
      asked.push(messages);
      const delegates = messages.includes("affida il lavoro") && !messages.includes('"role":"tool"');
      const own = messages.includes("quanto costa") && !messages.includes('"role":"tool"');
      const question = messages.includes("fai una domanda") && !messages.includes('"role":"tool"');
      const delta = own ? { tool_calls: [{ index: 0, id: "p1", type: "function", function: { name: "prezzo_bene", arguments: JSON.stringify({ bene: "trattore" }) } }] } : delegates ? { tool_calls: [{ index: 0, id: "a1", type: "function", function: { name: "agent", arguments: JSON.stringify({ description: "Scrivi", prompt: "scrivi il file" }) } }] } : question ? { tool_calls: [{ index: 0, id: "q1", type: "function", function: { name: "ask_user", arguments: JSON.stringify({ question: "Quale?" }) } }] } : wants ? { tool_calls: [{ index: 0, id: "w1", type: "function", function: { name: "write_file", arguments: JSON.stringify({ path: target, content: "ciao" }) } }] } : { content: messages.includes("FORMATO_RISPOSTA") ? structured(messages) : "scheda pronta" };
      res.setHeader("content-type", "text/event-stream");
      res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: own || wants || question || delegates ? "tool_calls" : "stop" }], usage: { prompt_tokens: 20, completion_tokens: 4 } })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise<void>(resolve => model.listen(0, "127.0.0.1", resolve));
  t.after(() => { model.closeAllConnections(); model.close(); rmSync(root, { recursive: true, force: true }); });
  const options: TalosOptions = { cwd: root, model: "lmstudio/prova", env: { HOME: root, TALOS_CONFIG_DIR: join(root, "config"), LMSTUDIO_HOST: `http://127.0.0.1:${(model.address() as { port: number }).port}`,
    TALOS_MANAGED_PERMISSIONS: join(root, "managed.json"), TALOS_MODELS_DEV: "0", TALOS_DEFAULT_TRUST: "deny", TALOS_COMPLETENESS: "0", TALOS_AUTO_TITLE: "0" } };
  writeFileSync(join(root, "managed.json"), JSON.stringify({ automationFlows: { schede: {} } }));
  const saved = (id: string) => {
    const folder = join(root, "config/integrations", id), read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
    return { map: read(join(folder, "map.json")), runs: readdirSync(join(folder, "runs")).filter(name => name.endsWith(".json")).map(name => read(join(folder, "runs", name)) as IntegrationRun) };
  };
  return { options, target, saved, asked, root };
}

const outcome = (run: IntegrationRun) => run.steps.map(step => [step.node, step.state]);

test("any script gets an answer in one line and nothing is written without permission", async t => {
  const { options, target } = await fixture(t);
  const answer = await ask("rispondi", options);
  assert.equal(answer.text, "scheda pronta");
  assert.ok(answer.usage!.inputTokens > 0);
  await ask("scrivi il file", options);
  assert.equal(existsSync(target), false);
});

test("the application decides permissions and can stop tools", async t => {
  const { options, target } = await fixture(t);
  await ask("scrivi il file", { ...options, onPermission: () => true, onTool: name => name === "write_file" ? "non qui" : undefined });
  assert.equal(existsSync(target), false);
  await assert.rejects(ask("scrivi il file", { ...options, onPermission: () => true, onTool: () => { throw new Error("controllo rotto"); } }), /controllo rotto/);
  assert.equal(existsSync(target), false);
  await ask("scrivi il file", { ...options, onPermission: async () => true, onTool: async () => null });
  assert.equal(readFileSync(target, "utf8"), "ciao");
});

test("text from the application is never run as a command and never attaches files", async t => {
  const { options, target, asked, root } = await fixture(t);
  writeFileSync(join(root, "privato.txt"), "contenuto-privato");
  for (const text of [`!touch ${target}`, "/goal scrivi per sempre", "/workflow:prova", "leggi @privato.txt"]) assert.equal((await ask(text, options)).text, "scheda pronta", text);
  assert.equal(existsSync(target), false);
  assert.ok(asked.some(messages => messages.includes("!touch")));
  assert.ok(asked.every(messages => !messages.includes("contenuto-privato")));
});

test("no agent starts outside the tool check", async t => {
  const { options, target } = await fixture(t), results: string[] = [];
  await ask("affida il lavoro", { ...options, onPermission: () => true, onTool: () => undefined, onEvent: event => { if (event.type === "tool_result") results.push(JSON.stringify(event)); } });
  assert.match(results.join(), /non posso avviare sub agent/);
  assert.equal(existsSync(target), false);
});

test("a question that nobody can answer does not leave the application waiting", async t => {
  const { options } = await fixture(t);
  assert.equal((await ask("fai una domanda", { ...options, timeoutMs: 20_000 })).text, "scheda pronta");
});

test("an answer can be asked as JSON and is corrected until it follows the schema", async t => {
  const { options } = await fixture(t), retries: unknown[] = [];
  const answer = await ask<{ bene: string; prezzo: number }>("descrivi il bene", { ...options, schema: CARD, onEvent: event => { if (event.type === "structured_retry") retries.push(event["reason"]); } });
  assert.deepEqual(answer.value, { bene: "trattore", prezzo: 1200 });
  assert.deepEqual(JSON.parse(answer.text), answer.value);
  assert.deepEqual(retries, ["$: manca prezzo"]);
  await assert.rejects(ask("sempre sbagliato", { ...options, schema: CARD }), (error: unknown) => error instanceof TalosError && error.code === "RPC_SCHEMA");
  await assert.rejects(ask("descrivi", { ...options, schema: { type: "inventato" } }), (error: unknown) => error instanceof TalosError && error.code === "RPC_BAD_SCHEMA");
});

test("a chat can be resumed or copied with instructions from the code", async t => {
  const { options, asked } = await fixture(t), first = new Talos({ ...options, instructions: "parla come un notaio" });
  await first.ask("la parola e' girasole");
  const id = await first.chatId();
  await first.close();
  assert.ok(asked.some(messages => messages.includes("parla come un notaio")));
  const resumed = new Talos({ ...options, resume: id });
  await resumed.ask("continua");
  assert.equal(await resumed.chatId(), id);
  assert.ok((await resumed.chats()).some(chat => chat.id === id));
  await resumed.close();
  assert.ok(asked.at(-1)!.includes("girasole"));
  const copy = new Talos({ ...options, resume: id, fork: true });
  await copy.ask("prosegui");
  assert.notEqual(await copy.chatId(), id);
  await copy.close();
  assert.ok(asked.at(-1)!.includes("girasole"));
  assert.throws(() => new Talos({ ...options, fork: true }), TalosError);
});

test("images reach the chat and wrong files are refused before starting", async t => {
  const { options, root } = await fixture(t), path = join(root, "punto.png"), talos = new Talos(options);
  t.after(() => talos.close());
  writeFileSync(path, Buffer.from(PIXEL, "base64"));
  await talos.ask("guarda", { images: [{ path }] });
  const session = readdirSync(join(root, "config"), { recursive: true, encoding: "utf8" }).filter(name => name.endsWith(".jsonl")).map(name => readFileSync(join(root, "config", name), "utf8")).join("");
  assert.ok(session.includes("punto.png") && session.includes("image/png"));
  await assert.rejects(talos.ask("guarda", { images: [{ path: join(root, "nota.txt") }] }), /tipo di immagine/);
});

test("the application answers the questions of Talos", async t => {
  const { options, asked } = await fixture(t), questions: string[] = [];
  await ask("fai una domanda", { ...options, onQuestion: ({ text }) => { questions.push(text); return "la seconda scheda"; } });
  assert.equal(questions.length, 1);
  assert.match(questions[0]!, /Quale/);
  assert.ok(asked.at(-1)!.includes("la seconda scheda"));
  await assert.rejects(ask("fai una domanda", { ...options, onQuestion: () => { throw new Error("modulo chiuso"); } }), /modulo chiuso/);
});

test("files and chat go back to before a request", async t => {
  const { options, target, asked } = await fixture(t), talos = new Talos({ ...options, onPermission: () => true });
  t.after(() => talos.close());
  await talos.ask("scrivi il file");
  assert.equal(existsSync(target), true);
  const [point] = await talos.rewindPoints();
  assert.deepEqual([point!.prompt, point!.files], ["scrivi il file", ["scritto.txt"]]);
  await assert.rejects(talos.rewind("manca"), /sconosciuto/);
  assert.deepEqual(await talos.rewind(point!.id), ["scritto.txt"]);
  assert.equal(existsSync(target), false);
  await talos.ask("rispondi");
  assert.ok(!asked.at(-1)!.includes("scrivi il file"));
});

test("a limit set by the code stops the work", async t => {
  const { options } = await fixture(t);
  await assert.rejects(ask("scrivi il file", { ...options, maxTurns: 1, onPermission: () => true }), TalosError);
});

test("a message sent during the work is accepted and outside it is refused", async t => {
  const { options, asked } = await fixture(t);
  let sent: Promise<void> | undefined;
  const talos = new Talos({ ...options, onPermission: async () => { sent = talos.send("usa anche il giallo"); await sent; return true; } });
  t.after(() => talos.close());
  await talos.ask("scrivi il file");
  assert.ok(sent);
  assert.ok(asked.some(messages => messages.includes("usa anche il giallo")));
  await assert.rejects(talos.send("tardi"), (error: unknown) => error instanceof TalosError && error.code === "RPC_NOT_RUNNING");
});

test("the work can be interrupted without waiting for the time limit", async t => {
  const { options } = await fixture(t), started = Date.now();
  let stopped: Promise<void> | undefined;
  const talos = new Talos({ ...options, onPermission: async () => { stopped = talos.interrupt(); await stopped; return false; } });
  t.after(() => talos.close());
  await talos.ask("scrivi il file").catch(() => {});
  assert.ok(stopped);
  assert.ok(Date.now() - started < 30_000);
  await assert.rejects(talos.interrupt(), (error: unknown) => error instanceof TalosError && error.code === "RPC_NOT_RUNNING");
});

test("start problems and cancellation reach the caller", async t => {
  const { options } = await fixture(t);
  await assert.rejects(ask("rispondi", { ...options, automationFlow: "manca" }), (error: unknown) => error instanceof TalosError && /automationFlows/.test(error.message));
  await assert.rejects(ask("rispondi", { ...options, command: ["programma-che-non-esiste"] }), TalosError);
  const talos = new Talos(options);
  t.after(() => talos.close());
  await assert.rejects(talos.ask("rispondi", { signal: AbortSignal.abort(new Error("annullato")) }), /annullato/);
  assert.equal((await talos.ask("rispondi")).text, "scheda pronta");
});

test("functions of any application become followed steps", async t => {
  const { options, saved } = await fixture(t), app = new App("fatture", "Fatture", { ...options, kind: "service" });
  t.after(() => app.close());
  const read = app.step("leggi", () => "fattura 12"), save = app.step("salva", (text: string) => text.toUpperCase(), { after: ["leggi", "riassumi"] });
  const result = await app.run(async () => { await read(); return save((await app.ask("riassumi", "rispondi")).text); });
  assert.equal(result, "SCHEDA PRONTA");
  assert.equal(await read(), "fattura 12");
  const broken = app.step("invia", async () => { throw new Error("posta spenta"); });
  await assert.rejects(app.run(() => broken()), /posta spenta/);
  const { map, runs } = saved("fatture"), good = runs.find(run => run.state === "completed")!, bad = runs.find(run => run.state === "failed")!;
  assert.equal(runs.length, 2);
  assert.equal(map.kind, "service");
  assert.deepEqual(outcome(good), [["leggi", "completed"], ["riassumi", "completed"], ["salva", "completed"]]);
  assert.ok(good.steps[1]!.usage!.inputTokens > 0);
  assert.equal(bad.steps[0]!.error, "posta spenta");
});

test("a LangGraph graph is mapped and followed, including a step waiting for a person", async t => {
  const { options, saved } = await fixture(t), app = new App("schede", "Schede", { ...options, automationFlow: "schede" });
  t.after(() => app.close());
  const write = app.talosStep("scrivi", (state: { bene: string }) => "Scheda di " + state.bene, { output: ({ text }) => ({ testo: text }) });
  let text = "";
  const graph: LangGraphLike = {
    getGraphAsync: async () => ({ nodes: { __start__: {}, leggi: {}, scrivi: {}, approva: {}, __end__: {} }, edges: [{ source: "__start__", target: "leggi" }, { source: "leggi", target: "scrivi" }, { source: "scrivi", target: "approva", data: "si", conditional: true }, { source: "approva", target: "__end__" }] }),
    stream: async () => (async function* () {
      yield ["tasks", { id: "1", name: "leggi", triggers: [], interrupts: [] }];
      yield ["tasks", { id: "1", name: "leggi", result: {}, interrupts: [], error: null }];
      yield ["tasks", { id: "2", name: "scrivi", triggers: [], interrupts: [] }];
      text = (await write({ bene: "trattore" })).testo;
      yield ["tasks", { id: "2", name: "scrivi", result: {}, interrupts: [], error: null }];
      yield ["values", { testo: text }];
      yield ["tasks", { id: "3", name: "approva", triggers: [], interrupts: [] }];
      yield ["tasks", { id: "3", name: "approva", result: {}, interrupts: [{ value: "va bene?" }], error: null }];
    })(),
  };
  assert.deepEqual(await app.invoke(graph, {}), { testo: "scheda pronta" });
  const { map, runs } = saved("schede");
  assert.deepEqual([map.framework, map.kind, map.automationFlow], ["LangGraph", "flow", "schede"]);
  assert.deepEqual(map.nodes.map((node: { kind: string }) => node.kind), ["start", "step", "talos", "step", "end"]);
  assert.equal(runs[0]!.state, "waiting");
  assert.deepEqual(outcome(runs[0]!), [["leggi", "completed"], ["scrivi", "completed"], ["approva", "waiting"]]);
});

test("a function is served to Talos as a tool", () => {
  const source = `import { serve } from ${JSON.stringify(fileURLToPath(new URL("../src/client/index.ts", import.meta.url)))};
    await serve(({ nome }) => { console.log("nota"); if (!nome) throw new Error("manca il nome"); return { nome }; }, { name: "cerca", description: "Cerca", inputSchema: { type: "object" } });`;
  const input = [{ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, { method: "notifications/initialized" }, { id: 2, method: "tools/list" }, { id: 3, method: "tools/call", params: { name: "cerca", arguments: { nome: "Rossi" } } }, { id: 4, method: "tools/call", params: { name: "cerca" } }]
    .map(line => JSON.stringify({ jsonrpc: "2.0", ...line })).join("\n") + "\n";
  const done = spawnSync(process.execPath, ["-e", source], { input, encoding: "utf8", timeout: 20_000 });
  const answers = new Map(done.stdout.trim().split("\n").map(line => JSON.parse(line)).map(answer => [answer.id, answer.result]));
  assert.equal(answers.get(1).protocolVersion, "2025-06-18");
  assert.equal(answers.get(2).tools[0].name, "cerca");
  assert.equal(answers.get(3).content[0].text, '{"nome":"Rossi"}');
  assert.equal(answers.get(4).isError, true);
});

test("options, chat and model are managed from the code", async t => {
  const { options } = await fixture(t), talos = new Talos({ ...options, excludeTools: ["web_fetch"], addDirs: [tmpdir()] });
  try {
    assert.match((await talos.model()).model, /prova$/);
    assert.ok((await talos.commands()).length > 0);
    await talos.rename("Prova dal codice");
    assert.equal(typeof (await talos.history())["sessionId"], "string");
    await assert.rejects(talos.model({ model: "nessuno/modello" }), (error: TalosError) => error.code === "RPC_BAD_MODEL");
  } finally { await talos.close(); }
});

test("a refusal carries its reason, loose events are heard and a broken answer has a code", async t => {
  const { root, options, target, asked } = await fixture(t);
  await ask("scrivi il file", { ...options, onPermission: () => ({ allow: false, reason: "solo di lunedi" }) });
  assert.equal(existsSync(target), false);
  assert.match(JSON.stringify(asked), /solo di lunedi/);
  const fake = join(root, "finto.mjs"), heard: unknown[] = [];
  const ready = { type: "capabilities", protocol: { name: "gobidgroup.talos-rpc", requests: ["prompt", "integration", "tool_guard"] } };
  writeFileSync(fake, `import { createInterface } from "node:readline";
const say = (id, event) => console.log(JSON.stringify({ id, event }));
let lines = 0;
createInterface({ input: process.stdin }).on("line", line => {
  const request = JSON.parse(line);
  if (++lines === 1) { say(request.id, ${JSON.stringify(ready)}); say(request.id, { type: "done" }); say(null, { type: "ui_notify", message: "ciao" }); say(null, { type: "permission_request", requestId: "p1", action: "bash", detail: "ls" }); }
  else if (request.type === "permission") say(null, { type: "ui_notify", message: "permesso " + request.allow });
  else console.log('{"id":"rotto');
});`);
  const talos = new Talos({ command: [process.execPath, fake], onEvent: event => heard.push(event["message"]) });
  for (let at = 0; at < 100 && heard.length < 2; at++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(heard, ["ciao", "permesso false"]);
  await assert.rejects(talos.ask("x"), (error: TalosError) => error.code === "PROTOCOL");
  await talos.close();
});

test("agents asked by the application work under the same tool check", async t => {
  const { options, target } = await fixture(t), seen: string[] = [], results: string[] = [];
  const onEvent = (event: { readonly type: string }) => { if (event.type === "tool_result") results.push(JSON.stringify(event)); };
  await ask("affida il lavoro", { ...options, agents: true, onPermission: () => true, onTool: name => { seen.push(name); return name === "write_file" ? "non qui" : undefined; }, onEvent });
  assert.deepEqual(seen.slice(0, 2), ["agent", "write_file"]);
  assert.equal(existsSync(target), false);
  assert.match(results.join(), /ESECUZIONE ATTIVITA CONCLUSA/);
  await ask("affida il lavoro", { ...options, agents: true, onPermission: () => true, onTool: () => undefined });
  assert.equal(readFileSync(target, "utf8"), "ciao");
});

test("the application can change what a tool receives", async t => {
  const { options, target, root } = await fixture(t), other = join(root, "altro.txt"), details: string[] = [];
  await ask("scrivi il file", { ...options, onPermission: (_action, detail) => { details.push(detail); return true; }, onTool: (name, input) => name === "write_file" ? { input: { ...input, path: other } } : undefined });
  assert.equal(existsSync(target), false);
  assert.equal(readFileSync(other, "utf8"), "ciao");
  assert.match(details.join(), /altro\.txt/);
});

test("functions of the application are offered as tools without a server", async t => {
  const { options, asked } = await fixture(t), inputSchema = { type: "object", properties: { bene: { type: "string" } }, required: ["bene"] };
  const tool = { name: "prezzo_bene", description: "Dice il prezzo di un bene", inputSchema };
  assert.equal((await ask("quanto costa", { ...options, programTools: [{ ...tool, run: ({ bene }: { bene: string }) => ({ bene, euro: 1200 }) }] })).text, "scheda pronta");
  assert.match(asked.at(-1)!, /1200/);
  assert.match(asked.at(-1)!, /STRUMENTI_APPLICAZIONE/);
  await ask("quanto costa", { ...options, programTools: [{ ...tool, run: () => { throw new Error("listino chiuso"); } }] });
  assert.match(asked.at(-1)!, /listino chiuso/);
  await assert.rejects(ask("quanto costa", { ...options, programTools: [{ ...tool, name: "bash", run: () => "" }] }), (error: TalosError) => error.code === "RPC_BAD_TOOLS");
});

test("chats can be archived and brought back", async t => {
  const { options } = await fixture(t), talos = new Talos(options);
  try {
    await talos.ask("rispondi");
    const id = await talos.chatId(), listed = async (archived?: boolean) => (await talos.chats({ archived })).map(chat => chat.id);
    await talos.archive();
    assert.deepEqual([(await listed()).includes(id), (await listed(true)).includes(id)], [false, true]);
    await talos.archive(id, false);
    assert.ok((await listed()).includes(id));
    await assert.rejects(talos.archive("s-inesistente"), (error: TalosError) => error.code === "RPC_ARCHIVE");
  } finally { await talos.close(); }
});
