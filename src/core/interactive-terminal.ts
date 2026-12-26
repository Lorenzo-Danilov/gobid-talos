import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { backgroundManager, newProcessTree, PROCESS_TAG_ENV, type BackgroundManager, type BgTask } from "./background.js";
import { ptyFrame, type PtyBackend } from "./pty-launch.js";
import { looksSecretValue, redactText } from "./secrets.js";
import { TerminalBuffer } from "./terminal-buffer.js";
import { TypedLines, type InputLine } from "./terminal-keys.js";

export const DEFAULT_TERMINAL_LIMIT = 4;
const MAX_TERMINAL_LIMIT = 16;
const BURST_BYTES = 64 * 1024 - 1;
const BURST_WINDOW_MS = 100;
const MIN_HIDDEN_LENGTH = 4;

export interface TerminalSize { readonly columns: number; readonly rows: number }
export interface PreparedProcess { readonly command: string; readonly args: readonly string[]; readonly env: NodeJS.ProcessEnv; readonly extraFds: readonly number[]; cleanup(): void }
export interface TerminalStart extends TerminalSize {
  readonly command: string;
  readonly cwd: string;
  readonly sessionId?: string;
  readonly description?: string;
  readonly backend: PtyBackend;
  readonly process: PreparedProcess;
}
export interface TerminalView extends TerminalSize {
  readonly id: string;
  readonly command: string;
  readonly status: BgTask["status"];
  readonly exitCode?: number;
  readonly lines: readonly string[];
  readonly cursor: { readonly row: number; readonly column: number };
  readonly fullScreen: boolean;
}
export interface PersonControl {
  readonly screen: string;
  readonly fullScreen: boolean;
  readonly ended: Promise<void>;
  write(data: string): void;
  resize(size: TerminalSize): void;
  release(): Promise<void>;
}

const wait = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

export function terminalLimit(env: NodeJS.ProcessEnv): number {
  const value = Number(env["TALOS_TERMINAL_MAX"]);
  return Number.isInteger(value) && value > 0 ? Math.min(value, MAX_TERMINAL_LIMIT) : DEFAULT_TERMINAL_LIMIT;
}

function descendants(root: number): readonly number[] {
  try {
    const table = execFileSync("ps", ["-A", "-o", "pid=", "-o", "ppid="], { encoding: "utf8", timeout: 2000 }).split("\n").map(line => line.trim().split(/\s+/).map(Number));
    const found = new Set([root]);
    for (let size = 0; size !== found.size;) {
      size = found.size;
      for (const [pid, parent] of table) if (pid && parent && found.has(parent)) found.add(pid);
    }
    return [...found].filter(pid => pid !== root);
  } catch { return []; }
}

export class InteractiveTerminal {
  private readonly buffer: TerminalBuffer;
  private readonly decoder = new StringDecoder("utf8");
  private readonly closed: Promise<void>;
  private listener: ((data: string) => void) | undefined;
  private hidden: readonly string[] = [];
  private lastOutputAt = 0;
  private outputCount = 0;
  private burst = 0;
  private burstTimer: ReturnType<typeof setTimeout> | undefined;
  private finished = false;
  private pendingLine: InputLine = { text: "", uncertain: false };

  constructor(private readonly child: ChildProcess, private readonly task: BgTask, private readonly manager: BackgroundManager,
    private readonly backend: PtyBackend, private readonly agentSize: TerminalSize, cleanup: () => void) {
    this.buffer = new TerminalBuffer(agentSize.columns, agentSize.rows);
    child.stdin?.on("error", () => {});
    child.stdout?.on("data", (data: Buffer) => this.receive(data));
    child.stderr?.on("data", (data: Buffer) => this.receive(data));
    this.closed = new Promise(resolve => {
      const end = (status: "done" | "failed" | "killed", code?: number): void => {
        if (this.finished) return;
        this.finished = true;
        clearTimeout(this.burstTimer);
        cleanup();
        manager.finishTask(task.id, status, code, status === "killed" ? "signal" : undefined);
        resolve();
      };
      child.once("error", () => end("failed"));
      child.once("close", (code, signal) => end(signal ? "killed" : code === 0 ? "done" : "failed", code ?? undefined));
    });
  }

  get id(): string { return this.task.id; }
  get command(): string { return this.task.command; }
  get sessionId(): string | undefined { return this.task.sessionId; }
  get running(): boolean { return !this.finished && this.task.status === "running"; }
  get heldByPerson(): boolean { return this.listener !== undefined; }
  get applicationCursor(): boolean { return this.buffer.applicationCursor; }
  get inputLine(): InputLine { return this.pendingLine; }
  get canResize(): boolean { return this.backend === "python"; }

  view(): TerminalView {
    this.assertAgentTurn();
    return { id: this.id, command: this.command, status: this.task.status, ...(this.task.exitCode !== undefined ? { exitCode: this.task.exitCode } : {}),
      columns: this.buffer.columns, rows: this.buffer.rows, lines: this.masked(this.buffer.lines()), cursor: this.buffer.position, fullScreen: this.buffer.alternate };
  }

  history(limit: number): readonly string[] {
    this.assertAgentTurn();
    return this.masked(this.buffer.pastLines(limit));
  }

  cursorLine(typed = ""): string {
    this.assertAgentTurn();
    return this.masked([this.buffer.cursorLine(typed)]).join("\n");
  }

  get lineIsPrivate(): boolean {
    return this.cursorLine() !== this.buffer.cursorLine();
  }

  type(data: string, line: InputLine): void {
    this.assertAgentTurn();
    if (!this.running) throw new Error("Il terminale e' chiuso");
    this.pendingLine = line;
    this.send(data);
  }

  async settle(maxMs: number, quietMs = 150, interrupted: () => boolean = () => false): Promise<void> {
    const started = Date.now(), before = this.outputCount;
    while (Date.now() - started < maxMs && this.running && !interrupted()) {
      if (this.outputCount !== before && Date.now() - this.lastOutputAt >= quietMs) return;
      await wait(20);
    }
  }

  handToPerson(size: TerminalSize, onOutput: (data: string) => void): PersonControl {
    this.assertAgentTurn();
    if (!this.running) throw new Error("Il terminale e' chiuso");
    const typed = new TypedLines(), screen = this.buffer.repaint(), fullScreen = this.buffer.alternate;
    let active = true, prompt: string | undefined, shownLines: readonly string[] = [];
    const noteLine = (): void => {
      if (prompt === undefined || this.buffer.alternate) return;
      const line = this.buffer.cursorLine(), text = (line.startsWith(prompt) ? line.slice(prompt.length) : line).trim();
      if (text) shownLines = [...shownLines.filter(known => known !== text), text].slice(-50);
    };
    this.listener = onOutput;
    this.resize(size);
    return {
      screen, fullScreen, ended: this.closed,
      write: data => {
        if (!active || !this.running) return;
        prompt ??= this.buffer.cursorLine();
        if (/[\r\n]/.test(data)) { noteLine(); prompt = undefined; }
        typed.push(data);
        this.send(data);
      },
      resize: next => { if (active) this.resize(next); },
      release: async () => {
        if (!active) return;
        active = false;
        await this.quiet();
        noteLine();
        this.resize(this.agentSize);
        await this.quiet();
        const lines = [...typed.all(), ...shownLines], values = lines.flatMap(line => line.split(/[\s=]+/)).filter(looksSecretValue);
        this.hidden = [...new Set([...this.hidden, ...lines, ...values])].filter(text => text.length >= MIN_HIDDEN_LENGTH).sort((a, b) => b.length - a.length);
        this.buffer.blank();
        this.pendingLine = { text: "", uncertain: true };
        this.listener = undefined;
        if (this.buffer.alternate) this.redraw();
      },
    };
  }

  async close(): Promise<void> {
    if (this.finished) return;
    const orphans = this.backend === "script" && this.child.pid ? descendants(this.child.pid) : [];
    if (this.backend === "python") this.child.stdin?.write(ptyFrame("C"));
    else for (const pid of orphans) try { process.kill(pid, "SIGHUP"); } catch { }
    await Promise.race([this.closed, wait(600)]);
    for (const pid of orphans) try { process.kill(pid, "SIGKILL"); } catch { }
    if (!this.finished) this.manager.kill(this.id, "user");
    await Promise.race([this.closed, wait(1500)]);
  }

  private async quiet(): Promise<void> {
    const limit = Date.now() + 1000;
    do await wait(40); while (Date.now() < limit && this.running && Date.now() - this.lastOutputAt < 200);
  }

  private redraw(): void {
    if (!this.canResize) return;
    this.resize({ columns: this.agentSize.columns, rows: Math.max(2, this.agentSize.rows - 1) });
    setTimeout(() => { if (this.running && !this.heldByPerson) this.resize(this.agentSize); }, 60).unref();
  }

  private assertAgentTurn(): void {
    if (this.heldByPerson) throw new Error("Il terminale e' in mano alla persona: aspetta che lo restituisca");
  }

  private masked(lines: readonly string[]): string[] {
    return this.hidden.length ? redactText(lines.join("\n"), this.hidden).split("\n") : [...lines];
  }

  private send(data: string): void {
    const body = Buffer.from(data, "utf8");
    this.child.stdin?.write(this.backend === "python" ? ptyFrame("D", body) : body);
  }

  private resize(size: TerminalSize): void {
    if (!this.canResize || !this.running) return;
    const body = Buffer.alloc(4);
    body.writeUInt16BE(size.columns, 0); body.writeUInt16BE(size.rows, 2);
    this.child.stdin?.write(ptyFrame("R", body));
    this.buffer.resize(size.columns, size.rows);
  }

  private receive(data: Buffer): void {
    this.lastOutputAt = Date.now();
    this.outputCount++;
    const text = this.decoder.write(data), replies = this.buffer.feed(text);
    if (this.listener) this.listener(text);
    else if (replies && this.running) this.send(replies);
    this.burst += data.length;
    if (!this.burstTimer) this.burstTimer = setTimeout(() => {
      this.burst = 0; this.burstTimer = undefined;
      this.child.stdout?.resume();
    }, BURST_WINDOW_MS);
    if (this.burst > BURST_BYTES) this.child.stdout?.pause();
  }
}

export class TerminalManager {
  private readonly terminals = new Map<string, InteractiveTerminal>();
  private exitHook = false;

  constructor(private readonly tasks: BackgroundManager = backgroundManager) {}

  start(options: TerminalStart): InteractiveTerminal {
    const { process: prepared, columns, rows } = options, tree = newProcessTree(prepared.command);
    const task = this.tasks.createTask(options.command, { cwd: options.cwd, ...(options.sessionId ? { sessionId: options.sessionId } : {}), ...(options.description ? { description: options.description } : {}) });
    let child: ChildProcess;
    try {
      child = spawn(prepared.command, prepared.args, { cwd: options.cwd, env: { ...prepared.env, [PROCESS_TAG_ENV]: tree.tag },
        stdio: ["pipe", "pipe", "pipe", ...prepared.extraFds], detached: true });
    } catch (error) { prepared.cleanup(); this.tasks.finishTask(task.id, "failed"); throw error; }
    this.tasks.setChild(task.id, child, true, tree);
    const terminal = new InteractiveTerminal(child, task, this.tasks, options.backend, { columns, rows }, () => prepared.cleanup());
    this.terminals.set(terminal.id, terminal);
    this.closeOnExit();
    return terminal;
  }

  get(id: string, sessionId: string | undefined): InteractiveTerminal | undefined {
    const terminal = this.terminals.get(id);
    return terminal && terminal.sessionId === sessionId ? terminal : undefined;
  }

  list(sessionId: string | undefined): readonly InteractiveTerminal[] {
    return [...this.terminals.values()].filter(terminal => terminal.sessionId === sessionId);
  }

  running(): number {
    return [...this.terminals.values()].filter(terminal => terminal.running).length;
  }

  forget(id: string): void {
    const terminal = this.terminals.get(id);
    if (terminal && !terminal.running) this.terminals.delete(id);
  }

  prune(): void {
    for (const id of [...this.terminals.values()].filter(terminal => !terminal.running).map(terminal => terminal.id).slice(0, -MAX_TERMINAL_LIMIT)) this.terminals.delete(id);
  }

  async closeSession(sessionId: string): Promise<void> {
    await Promise.all(this.list(sessionId).map(async terminal => { await terminal.close(); this.forget(terminal.id); }));
  }

  private closeOnExit(): void {
    if (this.exitHook) return;
    this.exitHook = true;
    process.once("exit", () => { for (const terminal of this.terminals.values()) if (terminal.running) this.tasks.kill(terminal.id, "user"); });
  }
}

export const terminalManager = new TerminalManager();
