import { describe, expect, test } from "bun:test";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

const require = createRequire(import.meta.url);
const root = join(import.meta.dir, "..", "editors", "vscode");
const { TalosRpcClient, collectRequest } = require(join(root, "src/rpc-client.js"));
const { ChatSession, permissionModeFor } = require(join(root, "src/chat-session.js"));
const { resolveTalosCommand, buildTalosArgs, buildTalosEnv } = require(join(root, "src/launch.js"));
const { CATALOG, languageOf, messagesFor } = require(join(root, "src/i18n.js"));
const { renderMarkdown } = require(join(root, "media/markdown.js"));
const { sessionItems, age } = require(join(root, "src/sessions.js"));
const { renderChatHtml } = require(join(root, "src/webview-html.js"));

type Written = { id: string; type: string; [key: string]: unknown };
type FakeChild = EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill: () => void };

function fakeSpawn() {
  const state = { written: [] as Written[], child: null as FakeChild | null, calls: [] as unknown[][] };
  const spawn = (...args: unknown[]) => {
    state.calls.push(args);
    const child: FakeChild = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: () => child.emit("exit", null, "SIGTERM"),
    });
    child.stdin.setEncoding("utf8");
    child.stdin.on("data", (chunk: string) => {
      for (const line of chunk.split("\n").filter(Boolean)) state.written.push(JSON.parse(line));
    });
    state.child = child;
    return child;
  };
  const reply = (id: string | null, event: unknown) => state.child!.stdout.write(JSON.stringify({ id, event }) + "\n");
  return { state, spawn, reply };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("TalosRpcClient", () => {
  test("scrive richieste JSON per riga e smista gli eventi anche spezzati", async () => {
    const fake = fakeSpawn();
    const client = new TalosRpcClient({ command: "talos", args: ["--rpc"], cwd: "/w", spawn: fake.spawn });
    const seen: unknown[] = [];
    client.onEvent((id: string, event: unknown) => seen.push([id, event]));
    const id = client.request("prompt", { text: "ciao" });
    await tick();
    expect(fake.state.calls[0]?.slice(0, 2)).toEqual(["talos", ["--rpc"]]);
    expect(fake.state.written).toEqual([{ text: "ciao", id, type: "prompt" }]);
    const line = JSON.stringify({ id, event: { type: "text", delta: "ok" } });
    fake.state.child!.stdout.write(line.slice(0, 10));
    fake.state.child!.stdout.write(line.slice(10) + "\nrumore non json\n");
    await tick();
    expect(seen).toEqual([[id, { type: "text", delta: "ok" }]]);
  });

  test("collectRequest raccoglie gli eventi fino a done", async () => {
    const fake = fakeSpawn();
    const client = new TalosRpcClient({ command: "talos", cwd: "/w", spawn: fake.spawn });
    const pending = collectRequest(client, "sessions", {}, 1000);
    await tick();
    const id = fake.state.written[0]!.id;
    fake.reply(id, { type: "sessions", sessions: [{ id: "s1" }] });
    fake.reply(id, { type: "done" });
    expect(await pending).toEqual([{ type: "sessions", sessions: [{ id: "s1" }] }]);
  });

  test("collectRequest fallisce se il processo esce", async () => {
    const fake = fakeSpawn();
    const client = new TalosRpcClient({ command: "talos", cwd: "/w", spawn: fake.spawn });
    const pending = collectRequest(client, "sessions", {}, 1000);
    await tick();
    fake.state.child!.stderr.write("modello mancante");
    await tick();
    fake.state.child!.emit("exit", 1, null);
    await expect(pending).rejects.toThrow("modello mancante");
    expect(client.running).toBe(false);
  });
});

describe("slash", () => {
  const { parseCommand, slashQuery, isShell, mergeCommands, filterCommands } = require(join(root, "media/slash.js"));

  test("riconosce comandi, ricerca e modalita' shell", () => {
    expect(parseCommand("/effort high")).toEqual({ name: "effort", args: "high" });
    expect(parseCommand("/home/x")).toBeNull();
    expect(slashQuery("/Com")).toBe("com");
    expect(slashQuery("/compact ora")).toBeNull();
    expect(isShell("!ls -la")).toBe(true);
    expect(isShell("> git status")).toBe(true);
    expect(isShell("ciao!")).toBe(false);
  });

  test("unisce i comandi senza duplicati e filtra prima per prefisso", () => {
    const merged = mergeCommands([{ name: "model" }, { name: "copy" }], [{ name: "copy" }, { name: "compact", description: "Compatta il contesto" }, { name: "deploy", description: "pubblica e compila" }]);
    expect(merged.map((c: { name: string }) => c.name)).toEqual(["model", "copy", "compact", "deploy"]);
    expect(filterCommands(merged, "co").map((c: { name: string }) => c.name)).toEqual(["copy", "compact", "deploy"]);
    expect(filterCommands(merged, "compila").map((c: { name: string }) => c.name)).toEqual(["deploy"]);
  });
});

describe("ChatSession", () => {
  function sessionWith() {
    const fake = fakeSpawn();
    const posted: Array<Record<string, unknown>> = [];
    const created: unknown[][] = [];
    const session = new ChatSession({
      createClient: (sessionId: string | null, continueLast: boolean) => {
        created.push([sessionId, continueLast]);
        return new TalosRpcClient({ command: "talos", cwd: "/w", spawn: fake.spawn });
      },
      post: (message: Record<string, unknown>) => posted.push(message),
      sessionId: "s-old",
      batchDelayMs: 0,
    });
    return { fake, posted, created, session };
  }

  test("configura i permessi interattivi e inoltra il turno alla webview", async () => {
    const { fake, posted, created, session } = sessionWith();
    session.handleMessage({ type: "prompt", text: "  fai il build  " });
    await tick();
    expect(created).toEqual([["s-old", false]]);
    expect(fake.state.written.map((w) => w.type)).toEqual(["configure", "model", "model", "commands", "history", "plan", "usage", "prompt"]);
    expect(fake.state.written[0]!.permMode).toBe("normal");
    expect(fake.state.written[2]!.refresh).toBe(true);
    const turnId = fake.state.written[7]!.id;
    expect(session.busy).toBe(true);
    fake.reply(turnId, { type: "text", delta: "fatto" });
    fake.reply(turnId, { type: "permission_request", requestId: "perm-1", action: "bash", detail: "make" });
    fake.reply(turnId, { type: "done" });
    await tick();
    const types = posted.flatMap((m) => m.type === "event" ? [m.event] : m.type === "events" ? (m.items as Array<{ event: unknown }>).map((item) => item.event) : [])
      .map((event) => (event as { type: string }).type);
    expect(types).toEqual(["text", "permission_request", "done"]);
    expect(posted.filter((m) => m.type === "event" || m.type === "events")).toHaveLength(1);
    expect(session.busy).toBe(false);
    expect(posted.at(-1)).toEqual({ type: "busy", busy: false });
  });

  test("chiede i comandi all'avvio e li passa alla webview", async () => {
    const { fake, posted, session } = sessionWith();
    session.connect();
    await tick();
    const request = fake.state.written.find((w) => w.type === "commands");
    expect(request).toBeDefined();
    fake.reply(request!.id, { type: "commands", commands: [{ name: "compact", hint: "", description: "x", source: "builtin" }] });
    await tick();
    expect(posted).toContainEqual({ type: "commands", commands: [{ name: "compact", hint: "", description: "x", source: "builtin" }] });
  });

  test("inoltra la risposta di permesso e l'interruzione al processo", async () => {
    const { fake, session } = sessionWith();
    session.handleMessage({ type: "prompt", text: "x" });
    session.handleMessage({ type: "permission", requestId: "perm-1", allow: true });
    session.handleMessage({ type: "abort" });
    await tick();
    expect(fake.state.written.slice(8)).toEqual([
      { requestId: "perm-1", allow: true, id: expect.any(String), type: "permission" },
      { id: expect.any(String), type: "abort" },
    ]);
  });

  test("dopo un'uscita anomala chiude i turni e riparte con --continue", async () => {
    const { fake, posted, created, session } = sessionWith();
    session.handleMessage({ type: "prompt", text: "x" });
    await tick();
    fake.state.child!.emit("exit", 1, null);
    await tick();
    expect(session.busy).toBe(false);
    expect(posted.some((m) => m.type === "exited")).toBe(true);
    session.handleMessage({ type: "prompt", text: "y" });
    expect(created).toEqual([["s-old", false], [null, true]]);
  });

  test("inoltra lo stato del modello e cambia modello ed effort", async () => {
    const { fake, posted, session } = sessionWith();
    session.connect();
    await tick();
    const stateId = fake.state.written[1]!.id;
    const state = { model: "anthropic/claude-opus-5-5", effort: "high", efforts: ["", "high"], models: ["anthropic/claude-opus-5-5"] };
    fake.reply(stateId, { type: "model_state", state });
    await tick();
    expect(posted).toContainEqual({ type: "model_state", state });
    session.handleMessage({ type: "model", effort: "low" });
    session.handleMessage({ type: "model", model: "openai/gpt-6" });
    session.handleMessage({ type: "model" });
    await tick();
    expect(fake.state.written.slice(7).map(({ id, ...rest }) => rest)).toEqual([
      { effort: "low", type: "model" },
      { model: "openai/gpt-6", type: "model" },
    ]);
    expect(session.modelChoice).toEqual({ model: "openai/gpt-6" });
  });

  test("inoltra usage e domande delle estensioni, e rimanda le risposte", async () => {
    const { fake, posted, session } = sessionWith();
    session.connect();
    await tick();
    const usageId = fake.state.written[6]!.id;
    expect(fake.state.written[6]!.type).toBe("usage");
    const report = { type: "usage_report", providerId: "claude-code", limits: null, session: { requests: 1 } };
    fake.reply(usageId, report);
    fake.reply(usageId, { type: "ui_request", requestId: "ui-1", kind: "confirm", title: "t", message: "m" });
    await tick();
    expect(posted).toContainEqual({ type: "usage", report });
    expect(posted).toContainEqual({ type: "ui", event: { type: "ui_request", requestId: "ui-1", kind: "confirm", title: "t", message: "m" } });
    session.handleMessage({ type: "ui_response", requestId: "ui-1", value: true });
    await tick();
    expect(fake.state.written.at(-1)).toMatchObject({ type: "ui_response", requestId: "ui-1", value: true });
  });

  test("riapplica modello e permessi quando il processo riparte", async () => {
    const { fake, session } = sessionWith();
    session.handleMessage({ type: "model", model: "openai/gpt-6" });
    session.handleMessage({ type: "permissions", mode: "bypassPermissions" });
    await tick();
    fake.state.child!.emit("exit", 1, null);
    await tick();
    fake.state.written.length = 0;
    session.connect();
    await tick();
    expect(fake.state.written.map(({ id, ...rest }) => rest)).toEqual([
      { permMode: "bypassPermissions", computerUse: "ask", type: "configure" },
      { model: "openai/gpt-6", type: "model" },
      { refresh: true, type: "model" },
      { type: "commands" },
      { type: "history" },
      { type: "plan" },
      { type: "usage" },
    ]);
  });

  test("cambia i permessi solo con modalita valide e lo comunica alla webview", async () => {
    const { fake, posted, session } = sessionWith();
    session.connect();
    session.handleMessage({ type: "permissions", mode: "plan" });
    session.handleMessage({ type: "permissions", mode: "allow" });
    session.handleMessage({ type: "permission", requestId: "perm-1", allow: true, mode: "acceptEdits" });
    await tick();
    expect(fake.state.written.filter((w) => w.type === "configure").map((w) => w.permMode)).toEqual(["normal", "plan"]);
    expect(fake.state.written.at(-1)).toMatchObject({ type: "permission", requestId: "perm-1", allow: true, mode: "acceptEdits" });
    expect(posted.filter((m) => m.type === "permissions")).toEqual([{ type: "permissions", mode: "plan" }]);
    const configureId = fake.state.written[0]!.id;
    fake.reply(configureId, { type: "perm_mode", mode: "auto" });
    await tick();
    expect(session.permissionMode).toBe("auto");
    expect(posted.at(-1)).toEqual({ type: "permissions", mode: "auto" });
    expect(permissionModeFor("auto")).toBe("auto");
    expect(permissionModeFor("bypass")).toBe("bypassPermissions");
    expect(permissionModeFor("interactive")).toBe("normal");
    expect(permissionModeFor("strano")).toBe("normal");
  });

  test("una nuova conversazione ferma il processo e pulisce la webview", async () => {
    const { posted, session } = sessionWith();
    session.handleMessage({ type: "prompt", text: "x" });
    session.handleMessage({ type: "new" });
    expect(posted).toContainEqual({ type: "cleared", sessionId: null });
    expect(session.busy).toBe(false);
  });
});

describe("launch", () => {
  const statOf = (files: string[]) => (file: string) => {
    if (files.includes(file)) return { isFile: () => true };
    throw new Error("ENOENT");
  };
  const linux = (files: string[]) => ({ stat: statOf(files), home: "/h", platform: "linux" });

  test("preferisce il talos incluso nell'estensione quando il comando e' quello predefinito", () => {
    const win = (files: string[]) => ({ stat: statOf(files), home: "C:\\h", platform: "win32", extensionDir: "/ext" });
    const bundled = join("/ext", "bin", "talos.exe");
    expect(resolveTalosCommand("talos", { PATH: "/a" }, win([bundled, join("/a", "talos.exe")]))).toBe(bundled);
    expect(resolveTalosCommand("", { PATH: "" }, win([bundled]))).toBe(bundled);
    expect(resolveTalosCommand("talos-dev", { PATH: "/a" }, win([bundled, join("/a", "talos-dev.exe")]))).toBe(join("/a", "talos-dev.exe"));
    expect(resolveTalosCommand("talos", { PATH: "/b" }, { ...linux(["/b/talos"]), extensionDir: "/ext" })).toBe("/b/talos");
  });

  test("trova talos nel PATH o nelle cartelle note", () => {
    expect(resolveTalosCommand("talos", { PATH: "/a:/b" }, linux(["/b/talos"]))).toBe("/b/talos");
    expect(resolveTalosCommand("", { PATH: "" }, linux(["/h/.gobidgroup-terminal/bin/talos"]))).toBe("/h/.gobidgroup-terminal/bin/talos");
    expect(resolveTalosCommand("/opt/talos", {}, linux([]))).toBeNull();
  });

  test("costruisce gli argomenti RPC", () => {
    expect(buildTalosArgs({ permissionMode: "interactive" }, null, false)).toEqual(["--rpc"]);
    const settings = { model: "opus", permissionMode: "bypass", extraArgs: ["--verbose", " "] };
    expect(buildTalosArgs(settings, "s1", true)).toEqual(["--rpc", "--model", "opus", "--resume", "s1", "--verbose"]);
    expect(buildTalosArgs({}, null, true)).toEqual(["--rpc", "--continue"]);
  });

  test("l'ambiente rimuove ELECTRON_RUN_AS_NODE e aggiunge solo stringhe", () => {
    const env = buildTalosEnv({ ELECTRON_RUN_AS_NODE: "1", A: "x" }, { B: "y", C: 3 });
    expect(env).toEqual({ A: "x", B: "y" });
  });
});

describe("i18n", () => {
  test("tutte le lingue hanno le stesse chiavi", () => {
    const keys = Object.keys(CATALOG.it).sort();
    for (const language of ["en", "es", "de"]) expect(Object.keys(CATALOG[language]).sort()).toEqual(keys);
    expect(languageOf("it-IT")).toBe("it");
    expect(languageOf("fr")).toBe("en");
    expect(messagesFor("de").allow).toBe("Erlauben");
  });

  test("il manifest ha le traduzioni di ogni chiave %nls%", () => {
    const manifest = readFileSync(join(root, "package.json"), "utf8");
    const used = [...new Set([...manifest.matchAll(/"%([^%"]+)%"/g)].map((match) => match[1]))].sort();
    for (const file of ["package.nls.json", "package.nls.it.json", "package.nls.es.json", "package.nls.de.json"]) {
      const values = JSON.parse(readFileSync(join(root, file), "utf8"));
      expect(Object.keys(values).sort()).toEqual(used);
    }
  });
});

describe("manifest", () => {
  test("la chat e' sia una vista della sidebar sia una scheda dell'editor", () => {
    const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    const views = Object.values(manifest.contributes.views).flat() as Array<{ id: string }>;
    expect(views.map((view) => view.id)).toEqual(["talos.chatView", "talos.sessionsView"]);
    expect(manifest.contributes.viewsContainers.secondarySidebar).toBeUndefined();
    expect(manifest.activationEvents).toContain("onWebviewPanel:talos.chatPanel");
    const commands = manifest.contributes.commands.map((command: { command: string }) => command.command);
    expect(commands).toContain("talos.openInNewWindow");
    const source = readFileSync(join(root, "extension.js"), "utf8");
    for (const command of commands) expect(source).toContain(`"${command}"`);
  });
});

describe("markdown", () => {
  test("escapa l'HTML e rende blocchi, liste e codice", () => {
    expect(renderMarkdown("ciao <b>\n**forte** e `x<y`")).toBe("<p>ciao &lt;b&gt;<br><strong>forte</strong> e <code>x&lt;y</code></p>");
    expect(renderMarkdown("- a\n- b\n\n1. c")).toBe("<ul><li>a</li><li>b</li></ul><ol><li>c</li></ol>");
    expect(renderMarkdown("```ts\nconst a = <T>1;\n```")).toBe('<pre data-lang="ts"><code>const a = &lt;T&gt;1;</code></pre>');
    expect(renderMarkdown("```\naperto")).toBe("<pre><code>aperto</code></pre>");
    expect(renderMarkdown("Siamo in **`/home/x`**, ok")).toBe("<p>Siamo in <strong><code>/home/x</code></strong>, ok</p>");
    expect(renderMarkdown("Siamo in ** `a*b` **")).toBe("<p>Siamo in <strong><code>a*b</code></strong></p>");
    expect(renderMarkdown("*corsivo* e [sito](https://gobidgroup.com)")).toBe('<p><em>corsivo</em> e <a href="https://gobidgroup.com">sito</a></p>');
    expect(renderMarkdown("> nota\n\n---")).toBe("<blockquote>nota</blockquote><hr>");
    expect(renderMarkdown("| ID | Stato |\n|---|---|\n| T01 | `fatto` |")).toBe('<div class="tv-table"><table><thead><tr><th>ID</th><th>Stato</th></tr></thead><tbody><tr><td>T01</td><td><code>fatto</code></td></tr></tbody></table></div>');
    expect(renderMarkdown("## Titolo")).toBe("<h4>Titolo</h4>");
  });
});

describe("sessioni", () => {
  test("ordina per aggiornamento e descrive eta' e messaggi", () => {
    const now = 10 * 3600 * 1000;
    const items = sessionItems([
      { id: "a", name: "vecchia", updatedAt: now - 2 * 3600 * 1000, messages: 3 },
      { id: "b", preview: "nuova\n riga", updatedAt: now - 90 * 1000 },
      { name: "senza id" },
    ], now, messagesFor("it"));
    expect(items.map((item: { id: string }) => item.id)).toEqual(["b", "a"]);
    expect(items[0].label).toBe("nuova riga");
    expect(items[1].description).toBe("2h - 3 messaggi");
    expect(age(now - 5000, now)).toBe("5s");
    expect(sessionItems(null, now, messagesFor("it"))).toEqual([]);
  });
});

describe("webview html", () => {
  test("usa una CSP con nonce e incorpora le stringhe in modo sicuro", () => {
    const html = renderChatHtml({
      nonce: "abc",
      cspSource: "vscode-resource:",
      language: "it",
      strings: { ...messagesFor("it"), title: "Talos \"<x>\"" },
      styleUri: "s.css",
      markdownUri: "m.js",
      scriptUri: "c.js",
      logoUri: "a.js",
      workspace: "gobid<",
      mode: "bypass",
    });
    expect(html).toContain("script-src 'nonce-abc'");
    expect(html).toContain('<script nonce="abc" src="m.js"></script>');
    expect(html).not.toContain("<x>");
    expect(html).toContain('<script nonce="abc" src="a.js"></script>');
    expect(html).toContain("Cosa costruiamo oggi?");
    expect(html).toContain('class="is-empty"');
    expect(html).toContain('class="suggestion" data-prompt="Spiegami la struttura di questo progetto"');
    expect(html).toContain("&quot;workspace&quot;:&quot;gobid&lt;&quot;");
    expect(html).not.toContain("gobid<");
    expect(html).toContain("&quot;Talos \\&quot;&lt;x&gt;\\&quot;&quot;");
  });
});
