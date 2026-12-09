import { createInterface } from "node:readline";
import type { Socket } from "node:net";
import { agentSocketPath, preparePrivateDirectory } from "../daemon/paths.js";
import { connectAgent, spawnAgentDaemon } from "../daemon/spawn.js";
import { initializeLanguage } from "../tui/language-preference.js";
import { tr } from "../tui/i18n.js";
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

function stringEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

export async function runThinClient(options: ThinClientOptions): Promise<number> {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const write = (text: string) => { if (text) output.write(text); };
  initializeLanguage(options.env);
  const parsed = parseThinArgs(options.argv);
  if (!parsed.ok) {
    process.stderr.write(parsed.error + "\n");
    return 2;
  }
  const socketPath = agentSocketPath(options.env, options.version);
  let socket: Socket;
  try {
    preparePrivateDirectory(socketPath);
    socket = options.connect
      ? await options.connect(socketPath)
      : await connectAgent(socketPath, {
        spawn: () => spawnAgentDaemon(socketPath, options.env),
        onSpawn: () => write(`${ANSI.dim}${tr("Avvio del processo condiviso...", "Starting the shared process...")}${ANSI.reset}\n`),
      });
  } catch (error) {
    process.stderr.write(tr("Processo condiviso non raggiungibile: {reason}", "Shared process unreachable: {reason}", { reason: error instanceof Error ? error.message : String(error) }) + "\n");
    return 1;
  }
  const renderer = new ThinRenderer(() => output.columns ?? 100);
  const rl = createInterface({ input, output, terminal: input.isTTY === true, prompt: "> ", historySize: 500 });
  const busy = new Set<string>();
  const asks: ThinAsk[] = [];
  let counter = 0;
  let opened = false;
  let closing = false;
  let exitCode = 0;
  let lastInterrupt = 0;
  const request = (type: string, fields: Record<string, unknown> = {}): string => {
    const id = `thin-${++counter}`;
    if (!socket.destroyed) socket.write(JSON.stringify({ id, type, ...fields }) + "\n");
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
    if (!busy.size && opened) { write(renderer.finishLine()); rl.prompt(); }
  };
  const answer = (reply: ReturnType<typeof askAnswer>) => {
    asks.shift();
    const { type, ...fields } = reply;
    request(type, fields);
    showPrompt();
  };
  socket.write(JSON.stringify({ type: "open", version: options.version, cwd: options.cwd ?? process.cwd(), ...parsed.args, env: stringEnv(options.env) }) + "\n");
  const done = new Promise<number>((resolve) => {
    const finish = () => {
      if (closing) return;
      closing = true;
      rl.close();
      socket.end();
      resolve(exitCode);
    };
    createInterface({ input: socket }).on("line", (raw) => {
      let message: { id?: unknown; event?: Record<string, unknown> };
      try { message = JSON.parse(raw) as typeof message; } catch { return; }
      const event = message.event;
      if (!event) return;
      const id = typeof message.id === "string" ? message.id : null;
      if (event["type"] === "opened") {
        opened = true;
        write(renderer.render(event));
        showPrompt();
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
      write(renderer.render(event));
      if (!opened && event["type"] === "error") { exitCode = 1; finish(); return; }
      if (id && busy.has(id) && (event["type"] === "done" || event["type"] === "error")) {
        busy.delete(id);
        showPrompt();
      }
    });
    socket.on("close", () => {
      if (!closing) write(renderer.finishLine() + `${ANSI.dim}${tr("Connessione chiusa.", "Connection closed.")}${ANSI.reset}\n`);
      finish();
    });
    socket.on("error", () => {});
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
  });
  return done;
}
