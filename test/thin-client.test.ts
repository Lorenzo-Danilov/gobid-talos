import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { daemonCliRequest } from "../src/core/cli-entry.ts";
import { startAgentDaemon, type SessionOpener } from "../src/daemon/agent-daemon.ts";
import { agentSocketPath, preparePrivateDirectory } from "../src/daemon/paths.ts";
import { connectAgent, selfCommand } from "../src/daemon/spawn.ts";
import { parseThinArgs } from "../src/thin/args.ts";
import { runThinClient } from "../src/thin/client.ts";
import { askAnswer, askFromEvent, cancelAnswer, ThinRenderer, toolSummary } from "../src/thin/view.ts";
import { setThinLanguage as setLanguage, tr } from "../src/thin/i18n.ts";
import { THIN_TRANSLATIONS } from "../src/tui/i18n-thin-catalog.ts";
import { TRANSLATIONS } from "../src/tui/i18n-catalog.ts";
import { readdirSync, readFileSync } from "node:fs";

const plain = (text: string) => text.replace(/\r?\x1b\[[0-9;?]*[A-Za-z]/g, "");

describe("thin client", () => {
  test("ogni testo del client ha la traduzione nel catalogo leggero e in quello globale", () => {
    const own = new Set(THIN_TRANSLATIONS.map(([english]) => english));
    const found: string[] = [];
    for (const file of readdirSync("src/thin")) {
      const source = readFileSync(join("src/thin", file), "utf8");
      for (const match of source.matchAll(/\btr\(\s*"(?:[^"\\]|\\.)*"\s*,\s*"((?:[^"\\]|\\.)*)"/g)) found.push(JSON.parse(`"${match[1]}"`));
    }
    expect(found.length).toBeGreaterThan(10);
    for (const english of found) {
      expect(own.has(english)).toBe(true);
      expect(TRANSLATIONS.has(english)).toBe(true);
    }
    setLanguage("de");
    expect(tr("Connessione chiusa.", "Connection closed.")).toBe("Verbindung geschlossen.");
  });

  test("riconosce --thin e --agent-daemon", () => {
    expect(daemonCliRequest(["--thin"])).toBe("thin");
    expect(daemonCliRequest(["--thin", "-c"])).toBe("thin");
    expect(daemonCliRequest(["--agent-daemon"])).toBe("agent-daemon");
    expect(daemonCliRequest(["--agent-daemon", "x"])).toBeUndefined();
    expect(daemonCliRequest(["-p", "--thin"])).toBeUndefined();
    expect(daemonCliRequest([])).toBeUndefined();
  });

  test("parseThinArgs", () => {
    setLanguage("en");
    expect(parseThinArgs(["--thin", "-c", "-m", "opus", "--yolo"])).toEqual({ ok: true, args: { continueLast: true, model: "opus", yolo: true } });
    expect(parseThinArgs(["--thin", "--resume", "s-1"])).toEqual({ ok: true, args: { sessionId: "s-1" } });
    expect(parseThinArgs(["--thin", "-m"])).toEqual({ ok: false, error: "-m requires a value" });
    expect(parseThinArgs(["--thin", "-p"])).toEqual({ ok: false, error: "Option not supported with --thin: -p" });
  });

  test("il comando del processo condiviso riusa l'eseguibile corrente", () => {
    expect(selfCommand("/$bunfs/root/talos", "/usr/bin/talos", [])).toEqual({ command: "/usr/bin/talos", args: ["--agent-daemon"] });
    expect(selfCommand("/repo/dist/index.js", "/usr/bin/node", ["--no-warnings"])).toEqual({ command: "/usr/bin/node", args: ["--no-warnings", "/repo/dist/index.js", "--agent-daemon"] });
  });

  test("la vista disegna testo, schede strumento ed errori", () => {
    setLanguage("en");
    const view = new ThinRenderer(() => 40);
    expect(plain(view.render({ type: "text", delta: "hello" }))).toBe("hello");
    expect(plain(view.render({ type: "tool_call", call: { id: "c1", name: "bash", input: { command: "ls   -la" } } }))).toBe("\n\u25cf bash ls -la\n");
    expect(plain(view.render({ type: "tool_result", result: { callId: "c1", output: "\nfile.txt\nother", isError: false } }))).toBe("  \u23bf file.txt\n");
    expect(plain(view.render({ type: "error", message: "boom" }))).toBe("Error: boom\n");
    expect(view.render({ type: "error", message: "interrotto", code: "RPC_ABORTED" })).toBe("");
    expect(view.render({ type: "usage" })).toBe("");
    expect(toolSummary({ path: "a".repeat(50) }, 10)).toBe("aaaaaaaaa\u2026");
  });

  test("domande di permesso e di interfaccia", () => {
    const permission = askFromEvent({ type: "permission_request", requestId: "p", action: "bash", detail: "rm x" })!;
    expect(askAnswer(permission, "s")).toEqual({ type: "permission", requestId: "p", allow: true });
    expect(askAnswer(permission, "yes")).toEqual({ type: "permission", requestId: "p", allow: true });
    expect(askAnswer(permission, "")).toEqual({ type: "permission", requestId: "p", allow: false });
    const select = askFromEvent({ type: "ui_request", kind: "select", requestId: "u", title: "t", items: ["a", "b"] })!;
    expect(askAnswer(select, "2")).toEqual({ type: "ui_response", requestId: "u", value: 1 });
    expect(askAnswer(select, "9")).toEqual({ type: "ui_response", requestId: "u", value: null });
    expect(cancelAnswer(select)).toEqual({ type: "ui_response", requestId: "u", value: null });
    expect(askFromEvent({ type: "ui_request", kind: "input", requestId: "i", title: "t" })).toEqual({ kind: "input", requestId: "i", title: "t" });
    expect(askFromEvent({ type: "text", delta: "x" })).toBeNull();
  });

  test("avvia il processo condiviso solo se manca", async () => {
    const dir = mkdtempSync(join(tmpdir(), "talos-thin-"));
    const path = join(dir, "run", "a.sock");
    preparePrivateDirectory(path);
    let spawned = 0;
    const opener: SessionOpener = async (request) => ({ sessionId: "s", cwd: request.cwd, model: "m", close: () => {} });
    let daemon: Awaited<ReturnType<typeof startAgentDaemon>> | undefined;
    const first = await connectAgent(path, { spawn: () => { spawned++; void startAgentDaemon({ socketPath: path, version: "1", open: opener }).then((started) => { daemon = started; }); } });
    first.destroy();
    const second = await connectAgent(path, { spawn: () => { spawned++; } });
    second.destroy();
    expect(spawned).toBe(1);
    await daemon?.close();
  });

  test("sessione completa: prompt, permesso, risposta e uscita", async () => {
    setLanguage("en");
    const dir = mkdtempSync(join(tmpdir(), "talos-thin-"));
    const env = { TALOS_CONFIG_DIR: dir, TALOS_LANGUAGE: "en" };
    const path = agentSocketPath(env, "7");
    preparePrivateDirectory(path);
    const received: unknown[] = [];
    const opener: SessionOpener = async (request, io) => {
      let promptId = "";
      createInterface({ input: io.input }).on("line", (line) => {
        const message = JSON.parse(line) as Record<string, unknown>;
        received.push(message);
        const emit = (id: string | null, event: Record<string, unknown>) => io.write(JSON.stringify({ id, event }) + "\n");
        if (message["type"] === "prompt") {
          promptId = String(message["id"]);
          emit(promptId, { type: "text", delta: "Running it." });
          emit(promptId, { type: "tool_call", call: { id: "c", name: "bash", input: { command: "ls" } } });
          emit(promptId, { type: "permission_request", requestId: "perm-1", action: "bash", detail: "ls" });
        }
        if (message["type"] === "permission") {
          emit(String(message["id"]), { type: "done" });
          emit(promptId, { type: "tool_result", result: { callId: "c", output: "a.txt", isError: false } });
          emit(promptId, { type: "done" });
        }
      });
      return { sessionId: "s-9", cwd: request.cwd, model: request.model ?? "mock", close: () => {} };
    };
    const daemon = await startAgentDaemon({ socketPath: path, version: "7", open: opener });
    const input = new PassThrough();
    const output = new PassThrough();
    let screen = "";
    output.on("data", (chunk: Buffer) => { screen += chunk.toString("utf8"); });
    const waitFor = async (needle: string) => {
      const deadline = Date.now() + 3000;
      while (!plain(screen).includes(needle)) {
        if (Date.now() > deadline) throw new Error("manca: " + needle + "\n" + plain(screen));
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    };
    const run = runThinClient({ version: "7", argv: ["--thin", "-m", "opus"], env, cwd: "/work", input, output: output as PassThrough & { columns?: number } });
    await waitFor("thin \u00b7 opus \u00b7 /work");
    input.write("list files\n");
    await waitFor("Allow? [y/n]");
    expect(plain(screen)).toContain("Running it.\n\u25cf bash ls");
    expect(plain(screen)).toContain("Permission required: bash");
    input.write("y\n");
    await waitFor("\u23bf a.txt");
    input.write("/exit\n");
    expect(await run).toBe(0);
    expect(received).toEqual([
      { id: "thin-1", type: "prompt", text: "list files" },
      { id: "thin-2", type: "permission", requestId: "perm-1", allow: true },
    ]);
    await daemon.close();
  });

  test("mostra il prompt prima della connessione e accoda l'input", async () => {
    setLanguage("en");
    const dir = mkdtempSync(join(tmpdir(), "talos-thin-"));
    const env = { TALOS_CONFIG_DIR: dir, TALOS_LANGUAGE: "en" };
    const path = agentSocketPath(env, "5");
    preparePrivateDirectory(path);
    const received: string[] = [];
    const opener: SessionOpener = async (request, io) => {
      createInterface({ input: io.input }).on("line", (line) => {
        received.push(line);
        const message = JSON.parse(line) as Record<string, unknown>;
        io.write(JSON.stringify({ id: message["id"], event: { type: "text", delta: "ok" } }) + "\n");
        io.write(JSON.stringify({ id: message["id"], event: { type: "done" } }) + "\n");
      });
      return { sessionId: "s", cwd: request.cwd, model: "m", close: () => {} };
    };
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const daemon = await startAgentDaemon({ socketPath: path, version: "5", open: opener });
    const { connectSocket } = await import("../src/daemon/spawn.ts");
    const input = new PassThrough();
    const output = new PassThrough();
    let screen = "";
    output.on("data", (chunk: Buffer) => { screen += chunk.toString("utf8"); });
    const run = runThinClient({ version: "5", argv: ["--thin"], env, cwd: "/w", input, output: output as PassThrough & { columns?: number },
      connect: async (socketPath) => { await gate; return connectSocket(socketPath); } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(plain(screen)).toBe("Talos /w\n> ");
    input.write("early\n");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(received).toEqual([]);
    release();
    const deadline = Date.now() + 3000;
    while (!plain(screen).includes("ok")) {
      if (Date.now() > deadline) throw new Error(plain(screen));
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(received.map((line) => JSON.parse(line).text)).toEqual(["early"]);
    expect(plain(screen)).toContain("thin \u00b7 m \u00b7 /w");
    input.write("/exit\n");
    expect(await run).toBe(0);
    await daemon.close();
  });

  test("esce con errore se il processo condiviso rifiuta la versione", async () => {
    setLanguage("en");
    const dir = mkdtempSync(join(tmpdir(), "talos-thin-"));
    const env = { TALOS_CONFIG_DIR: dir, TALOS_LANGUAGE: "en" };
    preparePrivateDirectory(agentSocketPath(env, "2"));
    const daemon = await startAgentDaemon({ socketPath: agentSocketPath(env, "2"), version: "3", open: async () => { throw new Error("no"); } });
    const output = new PassThrough();
    let screen = "";
    output.on("data", (chunk: Buffer) => { screen += chunk.toString("utf8"); });
    const code = await runThinClient({ version: "2", argv: ["--thin"], env, cwd: "/w", input: new PassThrough(), output: output as PassThrough & { columns?: number } });
    expect(code).toBe(1);
    expect(plain(screen)).toContain("Error: versione diversa");
    await daemon.close();
  });
});
