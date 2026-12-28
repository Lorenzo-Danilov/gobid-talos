import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFile, realpath, stat } from "node:fs/promises";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { resolve, extname } from "node:path";
import { insideStrict } from "../core/path-inside.js";
import { pathToFileURL } from "node:url";
import { terminateChildProcess } from "../core/background.js";
import type { Tool } from "../core/types.js";
import { recordOrEmpty } from "../core/values.js";
import { ReceiveBuffer } from "../core/receive-buffer.js";

const REQUEST_MS = 20_000, DIAGNOSTICS_MS = 3000;

async function listenOnce(): Promise<{ readonly port: number; connected(signal: AbortSignal): Promise<Socket>; close(): void }> {
  const server = createServer(), first = new Promise<Socket>(done => server.once("connection", socket => { server.close(); done(socket); }));
  await new Promise<void>((ready, failed) => { server.once("error", failed); server.listen(0, "127.0.0.1", ready); });
  return { port: (server.address() as AddressInfo).port, close: () => { server.close(); },
    connected: signal => new Promise((done, failed) => {
      const expired = (): void => failed(new Error("Il server LSP non si e' collegato in tempo"));
      signal.addEventListener("abort", expired, { once: true });
      void first.then(socket => { signal.removeEventListener("abort", expired); if (signal.aborted) socket.destroy(); else done(socket); });
    }) };
}

export class PluginLsp {
  private child?: ChildProcessWithoutNullStreams;
  private channel?: Socket;
  private sequence = 0;
  private pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  private incoming = new ReceiveBuffer();
  private connecting?: Promise<void>;
  private capabilities: Record<string, unknown> = {};
  private documents = new Map<string, { text: string; version: number }>();
  private diagnostics = new Map<string, unknown>();
  private readonly awaiting = new Set<() => void>();
  private readonly folder: string;
  private failure = "";
  private crashes = 0;
  constructor(private readonly config: Record<string, unknown>, private readonly cwd: string, private readonly env: NodeJS.ProcessEnv) {
    if (typeof config["command"] !== "string" || !config["command"].trim() || config["args"] !== undefined && (!Array.isArray(config["args"]) || config["args"].some(arg => typeof arg !== "string"))) throw new Error("Configurazione LSP non valida");
    for (const field of ["startupTimeout", "maxRestarts"]) if (config[field] !== undefined && (!Number.isInteger(config[field]) || Number(config[field]) < (field === "maxRestarts" ? 0 : 1))) throw new Error(`LSP: ${field} deve essere un numero intero`);
    if (config["workspaceFolder"] !== undefined && typeof config["workspaceFolder"] !== "string") throw new Error("LSP: workspaceFolder deve essere una cartella");
    this.folder = typeof config["workspaceFolder"] === "string" ? resolve(cwd, config["workspaceFolder"]) : cwd;
    if (config["transport"] !== undefined && !["stdio", "socket"].includes(String(config["transport"]))) throw new Error("LSP: transport deve essere stdio o socket");
  }
  private send(message: Record<string, unknown>): void {
    const output = this.config["transport"] === "socket" ? this.channel : this.child?.stdin;
    if (!output?.writable) throw new Error("Server LSP non connesso");
    const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }));
    output.write(`Content-Length: ${body.length}\r\n\r\n`); output.write(body);
  }
  private receive(chunk: Buffer): void {
    let buffer = this.incoming.add(chunk);
    if (this.incoming.size > 8 * 1024 * 1024) { this.close(); return; }
    while (buffer) {
      const end = buffer.indexOf("\r\n\r\n"); if (end < 0) return;
      const length = /(?:^|\r\n)Content-Length:\s*(\d+)/i.exec(buffer.subarray(0, end).toString())?.[1];
      if (!length || Number(length) > 8 * 1024 * 1024) { this.close(); return; }
      const total: number = end + 4 + Number(length);
      if (buffer.length < total) { this.incoming.keep(buffer, total); return; }
      const payload = buffer.subarray(end + 4, total); buffer = buffer.subarray(total); this.incoming.keep(buffer, 0);
      try {
        const message = recordOrEmpty(JSON.parse(payload.toString()));
        if (typeof message["method"] === "string") {
          if (message["method"] === "textDocument/publishDiagnostics") {
            const params = recordOrEmpty(message["params"]); this.diagnostics.set(String(params["uri"]), params["diagnostics"]);
            for (const wake of [...this.awaiting]) wake();
          }
          if (message["id"] !== undefined) {
            const supported = ["workspace/configuration", "workspace/workspaceFolders", "window/workDoneProgress/create", "client/registerCapability", "client/unregisterCapability"].includes(message["method"]);
            const result = message["method"] === "workspace/configuration" ? (Array.isArray(recordOrEmpty(message["params"])["items"]) ? recordOrEmpty(message["params"])["items"] as unknown[] : []).map(item => this.settingsFor(recordOrEmpty(item)["section"]))
              : message["method"] === "workspace/workspaceFolders" ? [{ uri: pathToFileURL(this.folder).href, name: "workspace" }] : null;
            this.send({ id: message["id"], ...(supported ? { result } : { error: { code: -32601, message: "Read-only LSP client: method not supported" } }) });
          }
        } else if (typeof message["id"] === "number") {
          const pending = this.pending.get(message["id"]);
          if (message["error"]) pending?.reject(new Error(String(recordOrEmpty(message["error"])["message"] ?? "Errore LSP")));
          else pending?.resolve(message["result"]);
        }
      } catch { this.close(); return; }
    }
  }
  private settingsFor(section: unknown): unknown {
    const settings = recordOrEmpty(this.config["settings"]);
    if (typeof section !== "string" || !section) return settings;
    return Object.hasOwn(settings, section) ? settings[section] : section.split(".").reduce<unknown>((value, key) => Object.hasOwn(recordOrEmpty(value), key) ? recordOrEmpty(value)[key] : null, settings);
  }
  private stopped(reason = ""): void {
    this.crashes += 1;
    if (reason) this.failure = reason;
    this.close();
  }
  private published(uri: string, signal: AbortSignal): Promise<void> {
    return new Promise(done => {
      const finish = (): void => { clearTimeout(timer); signal.removeEventListener("abort", finish); this.awaiting.delete(check); done(); };
      const check = (): void => { if (this.diagnostics.has(uri)) finish(); };
      const timer = setTimeout(finish, DIAGNOSTICS_MS);
      signal.addEventListener("abort", finish, { once: true }); this.awaiting.add(check); check();
    });
  }
  private async request(method: string, params: unknown, signal: AbortSignal, timeoutMs = REQUEST_MS): Promise<unknown> {
    const id = ++this.sequence, bound = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    bound.throwIfAborted();
    let abort: (() => void) | undefined;
    try {
      return await new Promise((resolve, reject) => {
        abort = () => { try { this.send({ method: "$/cancelRequest", params: { id } }); } catch {} reject(new Error("Richiesta LSP interrotta o scaduta")); };
        this.pending.set(id, { resolve, reject }); bound.addEventListener("abort", abort, { once: true });
        try { this.send({ id, method, params }); } catch (error) { reject(error); }
        if (bound.aborted) abort();
      });
    } finally { if (abort) bound.removeEventListener("abort", abort); this.pending.delete(id); }
  }
  async connect(signal: AbortSignal): Promise<void> {
    if (this.connecting) return this.connecting;
    const allowed = this.config["maxRestarts"];
    if (typeof allowed === "number" && this.crashes > allowed) throw new Error(`Il server LSP si e' chiuso ${this.crashes} volte e non viene riavviato${this.detail()}`);
    this.failure = "";
    this.connecting = (async () => {
      const env = recordOrEmpty(this.config["env"]);
      if (Object.values(env).some(value => typeof value !== "string")) throw new Error("Ambiente LSP non valido");
      const socket = this.config["transport"] === "socket" ? await listenOnce() : undefined, startupMs = typeof this.config["startupTimeout"] === "number" ? this.config["startupTimeout"] : REQUEST_MS;
      this.child = spawn(String(this.config["command"]), [...(this.config["args"] ?? []) as string[], ...(socket ? [`--socket=${socket.port}`] : [])], {
        cwd: this.folder, env: { ...this.env, ...env as Record<string, string> }, windowsHide: true, detached: process.platform !== "win32", stdio: "pipe" });
      const child = this.child;
      child.stdout.on("data", chunk => { if (this.child === child && !socket) this.receive(chunk); }); child.stderr.setEncoding("utf8").on("data", (text: string) => { if (this.child === child) this.failure = (this.failure + text).slice(-500); });
      child.stdin.on("error", () => {}); child.on("error", error => { if (this.child === child) this.stopped((error as NodeJS.ErrnoException).code === "ENOENT" ? `programma non trovato: ${String(this.config["command"])}` : error.message); }); child.on("close", () => { if (this.child === child) this.stopped(); });
      await new Promise<void>((started, failed) => { child.once("spawn", started); child.once("error", () => failed(new Error("Server LSP non avviato" + this.detail()))); }).catch(error => { socket?.close(); throw error; });
      if (socket) {
        const gone = new Promise<never>((_, failed) => { child.once("close", () => failed(new Error("Server LSP chiuso prima di collegarsi" + this.detail()))); });
        this.channel = await Promise.race([socket.connected(AbortSignal.any([signal, AbortSignal.timeout(startupMs)])), gone]).finally(() => socket.close());
        this.channel.on("data", (chunk: Buffer) => { if (this.child === child) this.receive(chunk); }).on("error", () => {}).on("close", () => { if (this.child === child) this.stopped(); });
      }
      const initialized = recordOrEmpty(await this.request("initialize", { processId: process.pid, rootUri: pathToFileURL(this.folder).href,
        workspaceFolders: [{ uri: pathToFileURL(this.folder).href, name: "workspace" }],
        capabilities: { general: { positionEncodings: ["utf-16"] }, workspace: { configuration: true, workspaceFolders: true, applyEdit: false }, textDocument: { publishDiagnostics: {}, hover: { contentFormat: ["markdown", "plaintext"] } } },
        initializationOptions: this.config["initializationOptions"] ?? {} }, signal, startupMs));
      this.capabilities = recordOrEmpty(initialized["capabilities"]); this.send({ method: "initialized", params: {} });
      if (this.config["settings"]) this.send({ method: "workspace/didChangeConfiguration", params: { settings: this.config["settings"] } });
    })().catch(error => { this.close(); throw error; });
    return this.connecting;
  }
  async query(operation: string, file: string, line: number, column: number, query: string, signal: AbortSignal): Promise<unknown> {
    await this.connect(signal);
    const uri = pathToFileURL(file).href, text = await readFile(file, "utf8");
    if (text.length > 2 * 1024 * 1024) throw new Error("File troppo grande per il server LSP");
    const previous = this.documents.get(uri);
    if (!previous) {
      this.documents.set(uri, { text, version: 1 });
      const languageId = String(recordOrEmpty(this.config["extensionToLanguage"])[extname(file)] ?? extname(file).slice(1));
      this.send({ method: "textDocument/didOpen", params: { textDocument: { uri, languageId, version: 1, text } } });
    } else if (previous.text !== text) {
      const version = previous.version + 1; this.documents.set(uri, { text, version }); this.diagnostics.delete(uri);
      this.send({ method: "textDocument/didChange", params: { textDocument: { uri, version }, contentChanges: [{ text }] } });
    }
    if (operation === "diagnostics") {
      if (this.capabilities["diagnosticProvider"]) return this.request("textDocument/diagnostic", { textDocument: { uri } }, signal);
      await this.published(uri, signal);
      return { diagnostics: this.diagnostics.get(uri) ?? [], pending: !this.diagnostics.has(uri) };
    }
    const methods: Record<string, string> = { definition: "textDocument/definition", references: "textDocument/references", hover: "textDocument/hover", symbols: "textDocument/documentSymbol", workspace_symbols: "workspace/symbol", implementations: "textDocument/implementation" };
    if (!methods[operation]) throw new Error("Operazione LSP non supportata");
    return this.request(methods[operation]!, operation === "workspace_symbols" ? { query } : {
      textDocument: { uri }, position: { line: line - 1, character: column - 1 }, ...(operation === "references" ? { context: { includeDeclaration: true } } : {}),
    }, signal);
  }
  private detail(): string {
    const text = this.failure.trim();
    return text ? `: ${text}` : "";
  }
  close(): void {
    for (const pending of this.pending.values()) pending.reject(new Error("Connessione LSP chiusa" + this.detail())); this.pending.clear();
    const child = this.child; this.child = undefined; this.channel?.destroy(); this.channel = undefined; this.connecting = undefined; this.incoming = new ReceiveBuffer(); this.documents.clear(); this.diagnostics.clear();
    if (child) terminateChildProcess(child, process.platform !== "win32");
  }
}

export function lspTool(plugin: string, server: string, client: PluginLsp, config: Record<string, unknown>, lifetime: AbortSignal): Tool {
  return { name: `lsp__${plugin}__${server}`, capabilities: ["code.intelligence"], execution: "serial",
    description: `Code intelligence LSP ${plugin}/${server}: definizioni, riferimenti, hover, simboli, implementazioni e diagnostica. Riga e colonna partono da 1. Non applica modifiche o comandi restituiti dal server.`,
    schema: { type: "object", properties: { operation: { type: "string", enum: ["definition", "references", "hover", "symbols", "workspace_symbols", "implementations", "diagnostics"] }, path: { type: "string" }, line: { type: "integer", minimum: 1 }, column: { type: "integer", minimum: 1 }, query: { type: "string" } }, required: ["operation", "path"] },
    handler: async (input, ctx) => {
      const signal = AbortSignal.any([ctx.signal, lifetime]); signal.throwIfAborted();
      const path = await realpath(resolve(ctx.cwd, String(input["path"] ?? "")));
      const info = await stat(path); if (!info.isFile() || info.size > 2 * 1024 * 1024) return { output: "File LSP non valido o troppo grande", isError: true };
      const roots = await Promise.all([ctx.cwd, ...(ctx.fsRoots ?? [])].map(root => realpath(root)));
      if (!roots.some(root => insideStrict(root, path))) return { output: "File fuori dalle radici autorizzate", isError: true };
      const line = Number(input["line"] ?? 1), column = Number(input["column"] ?? 1);
      if (!Number.isInteger(line) || !Number.isInteger(column) || line < 1 || column < 1) return { output: "Posizione LSP non valida", isError: true };
      if (!await ctx.confirm("code_intelligence", `${plugin}/${server} · ${String(config["command"])} ${Array.isArray(config["args"]) ? config["args"].length + " args" : ""}\n${input["operation"]}: ${path}`, signal) || signal.aborted) return { output: "Operazione LSP non autorizzata", isError: true };
      const data = await client.query(String(input["operation"]), path, line, column, String(input["query"] ?? ""), signal), output = JSON.stringify(data ?? null);
      return output.length > 64000 ? { output: output.slice(0, 64000) + "\n[LSP output truncated]", structuredContent: { truncated: true } } : output;
    },
  };
}
