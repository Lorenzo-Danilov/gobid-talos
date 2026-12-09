import { describe, expect, test } from "bun:test";
import { connect } from "node:net";
import { mkdtempSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DaemonRunningError, parseOpenRequest, startAgentDaemon, type SessionOpener } from "../src/daemon/agent-daemon.ts";
import { agentSocketPath, preparePrivateDirectory } from "../src/daemon/paths.ts";

const echoOpener = (closed: string[] = []): SessionOpener => async (request, io) => {
  const lines = createInterface({ input: io.input });
  lines.on("line", (line) => io.write(JSON.stringify({ id: "echo", event: { type: "echo", line, cwd: request.cwd } }) + "\n"));
  return { sessionId: "s-" + request.cwd.length, cwd: request.cwd, model: request.model ?? "m", close: () => { closed.push(request.cwd); } };
};

function socketIn(dir: string): string {
  return join(dir, "run", "a.sock");
}

function client(path: string) {
  const socket = connect(path);
  const events: Record<string, unknown>[] = [];
  const waiters: (() => void)[] = [];
  createInterface({ input: socket }).on("line", (line) => {
    events.push((JSON.parse(line) as { event: Record<string, unknown> }).event);
    for (const wake of waiters.splice(0)) wake();
  });
  const until = async (count: number) => {
    while (events.length < count) await new Promise<void>((resolve) => waiters.push(resolve));
    return events;
  };
  const closed = new Promise<void>((resolve) => socket.on("close", () => resolve()));
  return { socket, events, until, closed };
}

describe("agent daemon", () => {
  test("parseOpenRequest accetta solo open validi", () => {
    expect(parseOpenRequest("{\"type\":\"open\",\"version\":\"1\",\"cwd\":\"/w\",\"continueLast\":true,\"env\":{\"A\":\"x\",\"B\":3}}")).toEqual({ type: "open", version: "1", cwd: "/w", continueLast: true, env: { A: "x" } });
    expect(parseOpenRequest("{\"type\":\"prompt\"}")).toBeNull();
    expect(parseOpenRequest("nope")).toBeNull();
    expect(parseOpenRequest("{\"type\":\"open\",\"version\":\"1\",\"cwd\":\"\"}")).toBeNull();
  });

  test("apre una sessione per connessione e inoltra le righe", async () => {
    const dir = mkdtempSync(join(tmpdir(), "talos-daemon-"));
    const path = socketIn(dir);
    preparePrivateDirectory(path);
    const closed: string[] = [];
    const daemon = await startAgentDaemon({ socketPath: path, version: "9", open: echoOpener(closed) });
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, "run")).mode & 0o777).toBe(0o700);
    const first = client(path);
    const second = client(path);
    first.socket.write(JSON.stringify({ type: "open", version: "9", cwd: "/one" }) + "\nciao\n");
    second.socket.write(JSON.stringify({ type: "open", version: "9", cwd: "/two/x", model: "z" }) + "\n");
    const a = await first.until(2);
    const b = await second.until(1);
    expect(a.find((event) => event["type"] === "opened")).toEqual({ type: "opened", sessionId: "s-4", cwd: "/one", model: "m" });
    expect(a.find((event) => event["type"] === "echo")).toEqual({ type: "echo", line: "ciao", cwd: "/one" });
    expect(b[0]).toEqual({ type: "opened", sessionId: "s-6", cwd: "/two/x", model: "z" });
    expect(daemon.connections()).toBe(2);
    first.socket.end();
    await first.closed;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(closed).toEqual(["/one"]);
    expect(daemon.connections()).toBe(1);
    await daemon.close();
    await second.closed;
    expect(closed).toEqual(["/one", "/two/x"]);
  });

  test("rifiuta open non valido e versione diversa", async () => {
    const dir = mkdtempSync(join(tmpdir(), "talos-daemon-"));
    const path = socketIn(dir);
    preparePrivateDirectory(path);
    const daemon = await startAgentDaemon({ socketPath: path, version: "2", open: echoOpener() });
    const bad = client(path);
    bad.socket.write("{\"type\":\"prompt\"}\n");
    expect((await bad.until(1))[0]?.["code"]).toBe("DAEMON_BAD_OPEN");
    await bad.closed;
    const old = client(path);
    old.socket.write(JSON.stringify({ type: "open", version: "1", cwd: "/w" }) + "\n");
    expect((await old.until(1))[0]?.["code"]).toBe("DAEMON_VERSION");
    await old.closed;
    await daemon.close();
  });

  test("riporta l'errore dell'opener", async () => {
    const dir = mkdtempSync(join(tmpdir(), "talos-daemon-"));
    const path = socketIn(dir);
    preparePrivateDirectory(path);
    const daemon = await startAgentDaemon({ socketPath: path, version: "1", open: async () => { throw new Error("bootstrap fallito"); } });
    const c = client(path);
    c.socket.write(JSON.stringify({ type: "open", version: "1", cwd: "/w" }) + "\n");
    expect((await c.until(1))[0]).toEqual({ type: "error", message: "bootstrap fallito", code: "DAEMON_OPEN_FAILED" });
    await daemon.close();
  });

  test("sostituisce un socket orfano e non avvia un secondo processo", async () => {
    const dir = mkdtempSync(join(tmpdir(), "talos-daemon-"));
    const path = socketIn(dir);
    preparePrivateDirectory(path);
    writeFileSync(path, "");
    const daemon = await startAgentDaemon({ socketPath: path, version: "1", open: echoOpener() });
    await expect(startAgentDaemon({ socketPath: path, version: "1", open: echoOpener() })).rejects.toBeInstanceOf(DaemonRunningError);
    await daemon.close();
    expect(existsSync(path)).toBe(false);
  });

  test("si spegne dopo l'inattivita' solo senza connessioni", async () => {
    const dir = mkdtempSync(join(tmpdir(), "talos-daemon-"));
    const path = socketIn(dir);
    preparePrivateDirectory(path);
    let idle = 0;
    const daemon = await startAgentDaemon({ socketPath: path, version: "1", open: echoOpener(), idleMs: 60, onIdle: () => { idle++; } });
    const c = client(path);
    c.socket.write(JSON.stringify({ type: "open", version: "1", cwd: "/w" }) + "\n");
    await c.until(1);
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(idle).toBe(0);
    c.socket.end();
    await c.closed;
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(idle).toBe(1);
    await daemon.close();
  });

  test("il percorso del socket resta corto e dipende dalla versione", () => {
    const short = agentSocketPath({ TALOS_CONFIG_DIR: "/c" }, "0.1.15", "linux");
    expect(short).toBe("/c/run/agent-0.1.15.sock");
    const long = agentSocketPath({ TALOS_CONFIG_DIR: "/" + "x".repeat(120) }, "1", "linux");
    expect(long.length).toBeLessThan(108);
    expect(long.endsWith("agent-1.sock")).toBe(true);
    expect(agentSocketPath({ TALOS_CONFIG_DIR: "/c" }, "1", "win32").startsWith("\\\\.\\pipe\\talos-")).toBe(true);
  });
});

