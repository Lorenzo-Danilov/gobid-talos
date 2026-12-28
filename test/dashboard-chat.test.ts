import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAdminServer } from "../src/backend/admin-server.js";
import { Sources } from "../src/client/sources.js";
import { defaultSessionDir } from "../src/core/env-paths.js";
import { rememberProjectFolder } from "../src/core/project-folders.js";
import { dashboardKey } from "../src/dashboard/access.js";
import { loadAssets } from "../src/dashboard/assets.js";
import { createDashboard } from "../src/dashboard/server.js";
import type { ChatEvent } from "../src/enterprise/chat.js";
import { projects } from "../src/enterprise/projects.js";

const TOKEN = "t".repeat(40);

async function fixture(t: TestContext, readOnly = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-chat-"))), folder = join(root, "negozio"), target = join(folder, "nota.txt");
  const model = createServer((req, res) => {
    let body = "";
    req.on("data", chunk => { body += chunk; }).on("end", () => {
      if (!req.url?.endsWith("/chat/completions")) { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ data: [{ id: "prova" }] })); return; }
      const messages = JSON.stringify(JSON.parse(body).messages), writes = messages.includes("scrivi la nota") && !messages.includes('"role":"tool"');
      const delta = writes ? { tool_calls: [{ index: 0, id: "w1", type: "function", function: { name: "write_file", arguments: JSON.stringify({ path: target, content: "ciao" }) } }] } : { content: messages.includes("prima domanda") && messages.includes("seconda domanda") ? "ricordo tutto" : "ecco" };
      res.setHeader("content-type", "text/event-stream");
      res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: writes ? "tool_calls" : "stop" }], usage: { prompt_tokens: 5, completion_tokens: 2 } })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise<void>(resolve => model.listen(0, "127.0.0.1", resolve));
  const env: NodeJS.ProcessEnv = { HOME: root, USERPROFILE: root, TALOS_CONFIG_DIR: join(root, "config"), LMSTUDIO_HOST: `http://127.0.0.1:${(model.address() as { port: number }).port}`, TALOS_MODEL: "lmstudio/prova", TALOS_MANAGED_PERMISSIONS: join(root, "managed.json"),
    TALOS_MODELS_DEV: "0", TALOS_DEFAULT_TRUST: "deny", TALOS_COMPLETENESS: "0", TALOS_AUTO_TITLE: "0", TALOS_BACKEND_MANAGE_TOKEN: TOKEN, TALOS_BACKEND_PORT: "0" };
  const sessions = defaultSessionDir(folder, env), pages = join(root, "pagine");
  for (const place of [folder, sessions, pages]) mkdirSync(place, { recursive: true });
  writeFileSync(join(pages, "index.html"), "home");
  rememberProjectFolder({ cwd: folder, sessionDir: sessions }, env);
  const admin = createAdminServer(env), sources = new Sources([{ name: "Uno", url: "http://127.0.0.1:" + (await admin.listen()).port, token: TOKEN }]);
  const key = dashboardKey(), app = createDashboard({ sources, assets: loadAssets(pages)!, key, readOnly }), port = await app.listen(0), base = "http://127.0.0.1:" + port;
  t.after(async () => { await app.close(); await admin.close(); model.closeAllConnections(); model.close(); rmSync(root, { recursive: true, force: true }); });
  const post = (path: string, body: unknown) => fetch(base + path, { method: "POST", headers: { cookie: `talos-dashboard-${port}=` + key, origin: base, "content-type": "application/json" }, body: JSON.stringify(body) });
  const talk = async (fields: object, onEvent: (event: ChatEvent, chat: string) => Promise<void> = async () => {}): Promise<readonly ChatEvent[]> => {
    const response = await post("/api/chat", { project, ...fields }), events: ChatEvent[] = [];
    assert.equal(response.status, 200);
    let rest = "", chat = "";
    for await (const part of response.body!.pipeThrough(new TextDecoderStream())) {
      const pieces = (rest + part).split("\n\n");
      rest = pieces.pop()!;
      for (const piece of pieces.filter(item => item.startsWith("data: "))) {
        const event = JSON.parse(piece.slice(6)) as ChatEvent;
        if (event.type === "chat") chat = event.chat;
        events.push(event);
        await onEvent(event, chat);
      }
    }
    return events;
  };
  const project = projects(env)[0]!.id;
  return { post, talk, target, project };
}

const textOf = (events: readonly ChatEvent[]): string => events.flatMap(event => event.type === "text" ? [event.delta] : []).join("");

test("a chat answers and goes on from where it stopped", async t => {
  const { talk } = await fixture(t), first = await talk({ text: "prima domanda" }), started = first[0]!;
  assert.equal(started.type, "chat");
  assert.equal(textOf(first), "ecco");
  assert.equal(first.at(-1)!.type, "done");
  assert.equal(textOf(await talk({ text: "seconda domanda", chat: started.type === "chat" ? started.chat : "" })), "ricordo tutto");
});

test("an action waits for the answer given in the browser", async t => {
  const { talk, post, target } = await fixture(t);
  for (const allow of [false, true]) {
    const events = await talk({ text: "scrivi la nota" }, async (event, chat) => { if (event.type === "permission") { assert.equal(existsSync(target), false); assert.equal((await post("/api/chat/answer", { chat, id: event.id, allow })).status, 200); } });
    assert.ok(events.some(({ type }) => type === "permission"));
    assert.equal(existsSync(target), allow);
  }
});

test("a read only dashboard does not talk, and unknown chats are refused", async t => {
  const locked = await fixture(t, true);
  for (const path of ["/api/chat", "/api/chat/answer"]) assert.equal((await locked.post(path, { project: locked.project, text: "ciao" })).status, 403);
  const { post, project } = await fixture(t);
  assert.equal((await post("/api/chat", { project, text: "ciao", chat: "s-altra" })).status, 404);
  assert.equal((await post("/api/chat/answer", { chat: "s-altra", id: "x", allow: true })).status, 404);
});
