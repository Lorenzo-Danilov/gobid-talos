import { errorText } from "../core/values.js";
import { createInterface } from "node:readline";
import type { Socket } from "node:net";
import { agentSocketPath, preparePrivateDirectory } from "../daemon/paths.js";
import { connectAgent, spawnAgentDaemon } from "../daemon/spawn.js";
import { initializeThinLanguage, tr } from "./i18n.js";
import { parseThinArgs } from "./args.js";
import { ANSI, askAnswer, askFromEvent, askQuestion, cancelAnswer, ThinRenderer, type ThinAsk } from "./view.js";

export interface ThinClientOptions {
  readonly version: string;
  readonly argv: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly cwd?: string;
  readonly input?: NodeJS.ReadableStream & { isTTY?: boolean };
  readonly output?: NodeJS.WritableStream & { columns?: number };
  readonly connect?: (socketPath: string) => Promise<Socket>;
}

const EXIT_WINDOW_MS = 1500;
const CLEAR_LINE = "\r\x1b[2K";

function stringEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

export async function runThinClient(options: ThinClientOptions): Promise<number> {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const write = (text: string) => { if (text) output.write(text); };
  initializeThinLanguage(options.env);
  const parsed = parseThinArgs(options.argv);
  if (!parsed.ok) {
    process.stderr.write(parsed.error + "\n");
    return 2;
  }
  const cwd = options.cwd ?? process.cwd();
  const socketPath = agentSocketPath(options.env, options.version);
  const renderer = new ThinRenderer(() => output.columns ?? 100);
  write(`${ANSI.bold}Talos${ANSI.reset} ${ANSI.dim}${cwd}${ANSI.reset}\n`);
  const rl = createInterface({ input, output, terminal: input.isTTY === true, prompt: "> ", historySize: 500 });
  const busy = new Set<string>();
  const asks: ThinAsk[] = [];
  const outbox: string[] = [];
  let socket: Socket | undefined;
  let counter = 0;
  let opened = false;
  let closing = false;
  let exitCode = 0;
  let lastInterrupt = 0;
  const send = (line: string) => {
    if (!socket) { outbox.push(line); return; }
    if (!socket.destroyed) socket.write(line);
  };
  const request = (type: string, fields: Record<string, unknown> = {}): string => {
    const id = `thin-${++counter}`;
    send(JSON.stringify({ id, type, ...fields }) + "\n");
    return id;
  };
  const showPrompt = () => {
    const ask = asks[0];
    if (ask) {
      const question = askQuestion(ask, output.columns ?? 100);
      write(renderer.finishLine() + question.text);
      rl.setPrompt(question.prompt);
      rl.prompt();
      return;
    }
    rl.setPrompt("> ");
    if (!busy.size) { write(renderer.finishLine()); rl.prompt(); }
  };
  const answer = (reply: ReturnType<typeof askAnswer>) => {
    asks.shift();
    const { type, ...fields } = reply;
    request(type, fields);
    showPrompt();
  };
  const done = new Promise<number>((resolve) => {
    const finish = () => {
      if (closing) return;
      closing = true;
      rl.close();
      socket?.end();
      resolve(exitCode);
    };
    const onEvent = (raw: string) => {
      let message: { id?: unknown; event?: Record<string, unknown> };
      try { message = JSON.parse(raw) as typeof message; } catch { return; }
      const event = message.event;
      if (!event) return;
      const id = typeof message.id === "string" ? message.id : null;
      if (event["type"] === "opened") {
        opened = true;
        if (busy.size || asks.length) { write(renderer.finishLine() + renderer.render(event)); return; }
        write(CLEAR_LINE + renderer.render(event));
        rl.prompt(true);
        return;
      }
      const ask = askFromEvent(event);
      if (ask) {
        asks.push(ask);
        if (asks.length === 1) showPrompt();
        return;
      }
      if (event["type"] === "ui_cancel") {
        const index = asks.findIndex((pending) => pending.requestId === event["requestId"]);
        if (index >= 0) { asks.splice(index, 1); if (index === 0) showPrompt(); }
        return;
      }
      write((opened ? "" : CLEAR_LINE) + renderer.render(event));
      if (!opened && event["type"] === "error") { exitCode = 1; finish(); return; }
      if (id && busy.has(id) && (event["type"] === "done" || event["type"] === "error")) {
        busy.delete(id);
        showPrompt();
      }
    };
    const attach = (connected: Socket) => {
      socket = connected;
      connected.write(JSON.stringify({ type: "open", version: options.version, cwd, ...parsed.args, env: stringEnv(options.env) }) + "\n");
      for (const line of outbox.splice(0)) connected.write(line);
      createInterface({ input: connected }).on("line", onEvent);
      connected.on("close", () => {
        if (!closing) write(renderer.finishLine() + `${ANSI.dim}${tr("Connessione chiusa.", "Connection closed.")}${ANSI.reset}\n`);
        finish();
      });
      connected.on("error", () => {});
      if (closing) connected.end();
    };
    rl.on("line", (line) => {
      const ask = asks[0];
      if (ask) { answer(askAnswer(ask, line)); return; }
      const text = line.trim();
      if (!text) { showPrompt(); return; }
      if (text === "/exit" || text === "/quit") { finish(); return; }
      renderer.render({ type: "text", delta: "\n" });
      busy.add(request("prompt", { text: line }));
    });
    rl.on("SIGINT", () => {
      const ask = asks[0];
      if (ask) { write("\n"); answer(cancelAnswer(ask)); return; }
      if (busy.size) { request("abort"); return; }
      if (rl.line) { write("\n"); rl.write(null, { ctrl: true, name: "u" }); showPrompt(); return; }
      const now = Date.now();
      if (now - lastInterrupt < EXIT_WINDOW_MS) { write("\n"); finish(); return; }
      lastInterrupt = now;
      write(`\n${ANSI.dim}${tr("Premi di nuovo Ctrl+C per uscire", "Press Ctrl+C again to quit")}${ANSI.reset}\n`);
      showPrompt();
    });
    rl.on("close", finish);
    showPrompt();
    const connecting = (async () => {
      preparePrivateDirectory(socketPath);
      return options.connect
        ? options.connect(socketPath)
        : connectAgent(socketPath, { spawn: () => spawnAgentDaemon(socketPath, options.env), intervalMs: 5 });
    })();
    connecting.then(attach, (error: unknown) => {
      write(CLEAR_LINE);
      process.stderr.write(tr("Processo condiviso non raggiungibile: {reason}", "Shared process unreachable: {reason}", { reason: errorText(error) }) + "\n");
      exitCode = 1;
      finish();
    });
  });
  return done;
}
