import { EditorUnsupportedError, type EditorCommand, type EditorExit, type EditorFileAccess, type EditorHost, type EditorTerminal } from "../core/editor-host.js";

export interface AcpCallOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export type AcpClientCall = (method: string, params: Readonly<Record<string, unknown>>, options?: AcpCallOptions) => Promise<unknown>;

export interface AcpEditorCapabilities extends EditorFileAccess {
  readonly terminal: boolean;
}

export interface AcpEditorSession {
  readonly sessionId: () => string;
  readonly showTerminal: (callId: string, terminalId: string) => void;
}

export class AcpClientError extends Error {
  constructor(readonly code: number | undefined, message: string) {
    super(message);
  }
}

const METHOD_NOT_FOUND = -32601;
const FILE_TIMEOUT_MS = 10_000;
const CREATE_TIMEOUT_MS = 30_000;
const TERMINAL_TIMEOUT_MS = 10_000;
const TERMINAL_OUTPUT_BYTES = 200_000;
const REMEMBERED_FILES = 20;

export function editorCapabilities(params: Readonly<Record<string, unknown>> | undefined): AcpEditorCapabilities {
  const declared = params?.["clientCapabilities"] as { fs?: { readTextFile?: unknown; writeTextFile?: unknown }; terminal?: unknown } | undefined;
  return {
    read: declared?.fs?.readTextFile === true,
    write: declared?.fs?.writeTextFile === true,
    terminal: declared?.terminal === true,
  };
}

function remember<T>(map: Map<string, T>, key: string, value: T): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > REMEMBERED_FILES) map.delete(map.keys().next().value!);
}

export class AcpEditor implements EditorHost {
  private readonly terminals = new Map<string, EditorTerminal>();
  private readonly reads = new Map<string, string>();
  private readonly edits = new Map<string, { readonly before?: string; readonly after: string }>();

  constructor(private readonly call: AcpClientCall, private available: AcpEditorCapabilities, private readonly session: AcpEditorSession) {}

  fileAccess(): EditorFileAccess {
    return this.available;
  }

  hasTerminal(): boolean {
    return this.available.terminal;
  }

  async readTextFile(path: string, signal: AbortSignal): Promise<string> {
    const result = await this.ask("read", "fs/read_text_file", { path }, { timeoutMs: FILE_TIMEOUT_MS, signal }) as { content?: unknown } | null;
    if (typeof result?.content !== "string") throw new AcpClientError(undefined, "risposta dell'editor senza testo");
    remember(this.reads, path, result.content);
    return result.content;
  }

  async writeTextFile(path: string, content: string, signal: AbortSignal): Promise<void> {
    const before = this.reads.get(path);
    await this.ask("write", "fs/write_text_file", { path, content }, { timeoutMs: FILE_TIMEOUT_MS, signal });
    this.reads.delete(path);
    remember(this.edits, path, { ...(before !== undefined ? { before } : {}), after: content });
  }

  takeEdit(path: string): { readonly before?: string; readonly after: string } | undefined {
    const edit = this.edits.get(path);
    this.edits.delete(path);
    return edit;
  }

  async startCommand(command: EditorCommand, signal: AbortSignal): Promise<EditorTerminal> {
    const expired = AbortSignal.timeout(CREATE_TIMEOUT_MS);
    const creation = this.ask("terminal", "terminal/create", {
      command: command.command,
      args: command.args,
      env: Object.entries(command.env).map(([name, value]) => ({ name, value })),
      cwd: command.cwd,
      outputByteLimit: TERMINAL_OUTPUT_BYTES,
    }).then(result => {
      const id = (result as { terminalId?: unknown } | null)?.terminalId;
      if (typeof id !== "string" || !id) throw new AcpClientError(undefined, "risposta dell'editor senza terminale");
      return id;
    });
    const id = await firstOf(creation, AbortSignal.any([signal, expired])).catch((error: unknown) => {
      void creation.then(late => this.discard(late), () => {});
      throw error;
    });
    if (command.callId) this.session.showTerminal(command.callId, id);
    const terminal = this.terminal(id);
    this.terminals.set(id, terminal);
    return terminal;
  }

  close(): void {
    for (const id of this.terminals.keys()) this.discard(id);
    this.terminals.clear();
    this.reads.clear();
    this.edits.clear();
  }

  private terminal(terminalId: string): EditorTerminal {
    const limited = { timeoutMs: TERMINAL_TIMEOUT_MS };
    const exited = this.request("terminal/wait_for_exit", { terminalId }).then(exitOf);
    exited.catch(() => {});
    return {
      exited,
      output: async () => {
        const result = await this.request("terminal/output", { terminalId }, limited) as { output?: unknown; truncated?: unknown } | null;
        return { text: typeof result?.output === "string" ? result.output : "", truncated: result?.truncated === true };
      },
      kill: async () => { await this.request("terminal/kill", { terminalId }, limited); },
      release: async () => {
        this.terminals.delete(terminalId);
        await this.request("terminal/release", { terminalId }, limited);
      },
    };
  }

  private discard(terminalId: string): void {
    const quiet = (): void => {};
    void this.request("terminal/kill", { terminalId }, { timeoutMs: TERMINAL_TIMEOUT_MS }).catch(quiet)
      .then(() => this.request("terminal/release", { terminalId }, { timeoutMs: TERMINAL_TIMEOUT_MS })).catch(quiet);
  }

  private async ask(capability: keyof AcpEditorCapabilities, method: string, params: Readonly<Record<string, unknown>>, options?: AcpCallOptions): Promise<unknown> {
    try {
      return await this.request(method, params, options);
    } catch (error) {
      if (!(error instanceof AcpClientError) || error.code !== METHOD_NOT_FOUND) throw error;
      this.available = { ...this.available, [capability]: false };
      throw new EditorUnsupportedError(error.message);
    }
  }

  private async request(method: string, params: Readonly<Record<string, unknown>>, options?: AcpCallOptions): Promise<unknown> {
    return this.call(method, { sessionId: this.session.sessionId(), ...params }, options);
  }
}

function exitOf(result: unknown): EditorExit {
  const { exitCode, signal } = (result ?? {}) as { exitCode?: unknown; signal?: unknown };
  return { exitCode: typeof exitCode === "number" ? exitCode : null, signal: typeof signal === "string" ? signal : null };
}

export function firstOf<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = (): void => reject(new AcpClientError(undefined, "l'editor non ha risposto in tempo o la richiesta e' stata interrotta"));
    if (signal.aborted) { work.catch(() => {}); stop(); return; }
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}
