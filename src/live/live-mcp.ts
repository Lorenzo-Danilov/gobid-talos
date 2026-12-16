import { createInterface } from "node:readline";
import { basename } from "node:path";
import { connectLive, type LiveConnection } from "./live-client.js";
import { listLiveInstances, type LiveInstance } from "./live-registry.js";
import { LIVE_KEYS, type LiveTurnEnd } from "./live-protocol.js";
import { LIVE_APP_MIME, LIVE_APP_URI, liveAppHtml } from "./live-app.js";
import { LIVE_GUIDE, LIVE_GUIDE_URI } from "./live-guide.js";
import { framePatch, frameRevision, type LiveFrame } from "./live-frame.js";

const PROTOCOL_VERSION = "2025-06-18";
const DEFAULT_TOOL_WAIT_S = 50;
const MAX_ACTIONS = 30;
const MAX_APP_WAIT_MS = 5000;
const APP_FRAME_MS = 30;
const MAX_FRAMES = 8;
const QUIET_TOOLS = new Set(["talos_app_poll", "talos_app_input", "talos_instances", "talos_commands", "talos_saved_sessions", "talos_guide", "talos_memories", "talos_vault"]);
const APP_META: Json = { ui: { resourceUri: LIVE_APP_URI }, "ui/resourceUri": LIVE_APP_URI };
const APP_ONLY_META: Json = { ui: { resourceUri: LIVE_APP_URI, visibility: ["app"] }, "ui/resourceUri": LIVE_APP_URI };

export interface LiveAction { readonly at: number; readonly tool: string; readonly detail: string; readonly ok: boolean }

type Json = Readonly<Record<string, unknown>>;
interface RpcMessage { readonly jsonrpc?: string; readonly id?: number | string | null; readonly method?: string; readonly params?: Json }

const instanceArg = { instance: { type: "string", description: "Talos instance id, id prefix or folder name; default: the most recently started one" } };
const tabArg = { tab: { type: "string", description: "Tab id (main, chat:...), tab number 1-9 or title; default: the tab on screen" } };
const object = (properties: Json, required: readonly string[] = []): Json => ({ type: "object", properties: { ...properties, ...instanceArg }, ...(required.length ? { required } : {}) });

export const TALOS_ACTIONS: Readonly<Record<string, string>> = { state: "state", screen: "screen", keys: "keys", send: "send", models: "models", read: "read", wait: "wait", switch: "view", stop: "stop" };
const QUIET_ACTIONS = new Set(["state", "screen", "models", "read", "wait"]);

const talosSchema = object({
  action: { type: "string", enum: Object.keys(TALOS_ACTIONS) },
  text: { type: "string", description: "send: message or slash command" },
  keys: { type: "array", items: { type: "string" }, description: `keys: ${Object.keys(LIVE_KEYS).join(", ")}, single characters, click@col,row, wheelup@col,row, wheeldown@col,row` },
  ...tabArg,
  wait: { type: "boolean", description: "send: wait for the end of the turn, default true" },
  timeout_s: { type: "number", description: `send, wait: seconds, default ${DEFAULT_TOOL_WAIT_S}` },
  limit: { type: "number", description: "read: messages, default 20" },
  refresh: { type: "boolean", description: "models: reload provider catalogs" },
  screen: { type: "boolean", description: "state, models: also return the terminal screen" },
}, ["action"]);

export const LIVE_MCP_TOOLS: readonly { readonly name: string; readonly method: string; readonly description: string; readonly inputSchema: Json; readonly _meta?: Json }[] = [
  { name: "talos", method: "talos", description: "Drive Talos. action: state | screen | keys (returns the settled screen) | send (message or slash command; panels return the screen at once) | models | read | wait | switch | stop.", inputSchema: talosSchema },
  { name: "talos_show", method: "state", description: "Open the live Talos view in this chat. Once per session.", inputSchema: object({}), _meta: APP_META },
  { name: "talos_app_poll", method: "poll", description: "Live view only: frame rows changed since rev.", inputSchema: object({ rev: { type: "string" }, wait_ms: { type: "number" } }), _meta: APP_ONLY_META },
  { name: "talos_app_input", method: "keys", description: "Live view only: user input.", inputSchema: object({ keys: { type: "array", items: { type: "string" } } }, ["keys"]), _meta: APP_ONLY_META },
  { name: "talos_instances", method: "", description: "Open Talos terminals: folder, title, tabs.", inputSchema: { type: "object", properties: {} } },
  { name: "talos_new_chat", method: "new_chat", description: "Open a parallel chat tab.", inputSchema: object({}), _meta: APP_META },
  { name: "talos_saved_sessions", method: "saved", description: "Saved sessions of this folder.", inputSchema: object({}) },
  { name: "talos_resume", method: "resume", description: "Resume a saved session in a tab.", inputSchema: object({ session_id: { type: "string" } }, ["session_id"]), _meta: APP_META },
  { name: "talos_close_tab", method: "close", description: "Close a parallel chat tab.", inputSchema: object(tabArg, ["tab"]) },
  { name: "talos_commands", method: "commands", description: "Slash commands of Talos.", inputSchema: object({}) },
  { name: "talos_guide", method: "guide", description: "How to drive Talos. Read it first.", inputSchema: { type: "object", properties: {} } },
  { name: "talos_memories", method: "memories", description: "Project memory: index, name reads one, query filters.", inputSchema: object({ name: { type: "string" }, query: { type: "string" } }) },
  { name: "talos_vault", method: "vault", description: "Names of the vault secrets, never values.", inputSchema: object({}) },
];

export interface LiveMcpDeps {
  readonly list: (env: NodeJS.ProcessEnv) => readonly LiveInstance[];
  readonly connect: (instance: LiveInstance) => Promise<LiveConnection>;
}

export class TalosLiveMcp {
  private client = "";
  private readonly connections = new Map<string, LiveConnection>();
  private actions: readonly LiveAction[] = [];
  private frames = new Map<string, readonly string[]>();

  constructor(private readonly env: NodeJS.ProcessEnv, private readonly write: (message: Json) => void,
    private readonly deps: LiveMcpDeps = { list: listLiveInstances, connect: instance => connectLive(instance) }) {}

  close(): void {
    for (const connection of this.connections.values()) connection.close();
    this.connections.clear();
  }

  async handle(message: RpcMessage): Promise<Json | undefined> {
    const id = message.id;
    if (id === undefined || id === null) return undefined;
    try {
      return { jsonrpc: "2.0", id, result: await this.dispatch(message.method ?? "", message.params ?? {}) };
    } catch (error) {
      const code = error instanceof MethodNotFound ? -32601 : -32603;
      return { jsonrpc: "2.0", id, error: { code, message: error instanceof Error ? error.message : String(error) } };
    }
  }

  private async dispatch(method: string, params: Json): Promise<unknown> {
    switch (method) {
      case "initialize": {
        const info = params["clientInfo"] as { name?: unknown; title?: unknown } | undefined;
        this.client = String(info?.title ?? info?.name ?? "").slice(0, 60);
        const requested = typeof params["protocolVersion"] === "string" ? params["protocolVersion"] : PROTOCOL_VERSION;
        return { protocolVersion: requested, capabilities: { tools: { listChanged: false }, resources: { listChanged: false }, logging: {} },
          serverInfo: { name: "talos", title: "GobidGroup Talos", version: "1" },
          instructions: "Drive the Talos terminals open on this machine; everything you do appears live to the user. Read talos_guide first, call talos_show once to open the live view, then use the talos tool with an action." };
      }
      case "ping": return {};
      case "logging/setLevel": return {};
      case "tools/list": return { tools: LIVE_MCP_TOOLS.map(({ name, description, inputSchema, _meta }) => ({ name, description, inputSchema, ...(_meta ? { _meta } : {}) })) };
      case "resources/list": return { resources: [{ uri: LIVE_APP_URI, name: "talos-live", title: "Talos live", description: "Live view of the open Talos terminals", mimeType: LIVE_APP_MIME },
        { uri: LIVE_GUIDE_URI, name: "talos-guide", title: "Talos guide", description: "How to drive Talos from an MCP client", mimeType: "text/markdown" }] };
      case "resources/templates/list": return { resourceTemplates: [] };
      case "resources/read": {
        if (params["uri"] === LIVE_GUIDE_URI) return { contents: [{ uri: LIVE_GUIDE_URI, mimeType: "text/markdown", text: LIVE_GUIDE }] };
        if (params["uri"] !== LIVE_APP_URI) throw new Error(`Resource not found: ${String(params["uri"])}`);
        return { contents: [{ uri: LIVE_APP_URI, mimeType: LIVE_APP_MIME, text: liveAppHtml(), _meta: { ui: { prefersBorder: true } } }] };
      }
      case "tools/call": return this.call(String(params["name"] ?? ""), (params["arguments"] ?? {}) as Json);
      default: throw new MethodNotFound(method);
    }
  }

  private async call(name: string, args: Json): Promise<Json> {
    const tool = LIVE_MCP_TOOLS.find(entry => entry.name === name);
    if (!tool) return toolResult({ error: `unknown tool: ${name}` }, true);
    const action = tool.method === "talos" ? String(args["action"] ?? "") : "";
    const method = tool.method === "talos" ? TALOS_ACTIONS[action] : tool.method;
    if (method === undefined) return toolResult({ error: `unknown action: ${action}; use ${Object.keys(TALOS_ACTIONS).join(", ")}` }, true);
    const record = (ok: boolean): void => {
      if (QUIET_TOOLS.has(name) || QUIET_ACTIONS.has(action)) return;
      const detail = ["text", "tab", "session_id", "keys"].flatMap(key => args[key] === undefined ? [] : [String(Array.isArray(args[key]) ? (args[key] as unknown[]).join(" ") : args[key])]).join(" · ");
      this.actions = [...this.actions, { at: Date.now(), tool: action ? `talos_${action}` : name, detail: detail.replace(/\s+/g, " ").slice(0, 120), ok }].slice(-MAX_ACTIONS);
    };
    try {
      if (method === "guide") return { content: [{ type: "text", text: LIVE_GUIDE }] };
      if (!method) return toolResult({ instances: await this.instances() });
      const connection = await this.connection(typeof args["instance"] === "string" ? args["instance"] : undefined);
      const { instance: _instance, action: _action, screen: withScreen, ...rest } = args;
      if (method === "poll") return appResult(await this.poll(connection, typeof rest["rev"] === "string" ? rest["rev"] : undefined, typeof rest["wait_ms"] === "number" ? rest["wait_ms"] : 0));
      if (name === "talos_app_input") { await connection.request("keys", rest); return appResult({ ok: true }); }
      const params = method === "send" ? { timeout_s: DEFAULT_TOOL_WAIT_S, ...rest, origin: this.client }
        : method === "wait" ? { timeout_s: DEFAULT_TOOL_WAIT_S, ...rest } : rest;
      const result = await connection.request(method, params);
      record(true);
      if (withScreen === true && (method === "state" || method === "models") && result && typeof result === "object") {
        const screen = await connection.request("screen") as { lines?: unknown };
        return toolResult({ ...(result as Json), screen: screen.lines ?? [] });
      }
      return toolResult(result);
    } catch (error) {
      record(false);
      const message = error instanceof Error ? error.message : String(error);
      if (method === "poll") return appResult({ error: message, actions: this.actions });
      return toolResult({ error: message }, true);
    }
  }

  private async poll(connection: LiveConnection, known: string | undefined, waitMs: number): Promise<Json> {
    const deadline = Date.now() + Math.max(0, Math.min(MAX_APP_WAIT_MS, waitMs));
    let frame: LiveFrame, rev: string;
    for (;;) {
      frame = await connection.request("frame") as LiveFrame;
      rev = frameRevision(frame);
      if (rev !== known || Date.now() >= deadline || connection.closed) break;
      await new Promise(resolve => setTimeout(resolve, APP_FRAME_MS));
    }
    const state = await connection.request("state");
    const base = known && rev !== known ? this.frames.get(known) : undefined;
    this.frames.set(rev, frame.lines);
    while (this.frames.size > MAX_FRAMES) this.frames.delete(this.frames.keys().next().value!);
    const patch = rev === known ? { rev, base: known, columns: frame.columns, rows: frame.lines.length, background: frame.background, foreground: frame.foreground, changes: [], ...(frame.cursor ? { cursor: frame.cursor } : {}) }
      : framePatch(frame, rev, base && known ? { rev: known, lines: base } : undefined);
    return { instance: connection.instance.id, state, frame: patch, actions: this.actions };
  }

  private async instances(): Promise<readonly Json[]> {
    const out: Json[] = [];
    for (const instance of this.deps.list(this.env)) {
      try {
        const state = await (await this.open(instance)).request("state") as Json;
        out.push({ instance: instance.id, folder: instance.cwd, title: state["title"], viewed: state["viewed"], tabs: state["tabs"] });
      } catch { out.push({ instance: instance.id, folder: instance.cwd, unreachable: true }); }
    }
    return out;
  }

  private async connection(selector: string | undefined): Promise<LiveConnection> {
    const instances = this.deps.list(this.env);
    if (!instances.length) throw new Error("No Talos terminal is open: start `talos` in a folder first.");
    const key = selector?.trim();
    const instance = !key ? instances[0]! : instances.find(entry => entry.id === key)
      ?? instances.find(entry => entry.id.startsWith(key)) ?? instances.find(entry => basename(entry.cwd) === key || entry.cwd === key);
    if (!instance) throw new Error(`Talos instance not found: ${key}`);
    return this.open(instance);
  }

  private async open(instance: LiveInstance): Promise<LiveConnection> {
    const existing = this.connections.get(instance.id);
    if (existing && !existing.closed) return existing;
    const connection = await this.deps.connect(instance);
    this.connections.set(instance.id, connection);
    connection.onTurnEnd(end => this.notify(instance, end));
    try { await connection.request("subscribe"); } catch { }
    return connection;
  }

  private notify(instance: LiveInstance, end: LiveTurnEnd): void {
    this.write({ jsonrpc: "2.0", method: "notifications/message", params: { level: "info", logger: "talos",
      data: { event: "turn_end", instance: instance.id, folder: instance.cwd, tab: end.tab, title: end.title, reply: end.reply.slice(0, 2000) } } });
  }
}

class MethodNotFound extends Error {
  constructor(method: string) { super(`Method not found: ${method}`); }
}

function appResult(value: Json): Json {
  return { content: [{ type: "text", text: "talos view update" }], structuredContent: value };
}

function toolResult(value: unknown, isError = false): Json {
  const structured = value && typeof value === "object" && !Array.isArray(value) ? value as Json : { value };
  const reply = typeof structured["reply"] === "string" && structured["reply"] ? `${structured["reply"]}\n\n` : "";
  return { content: [{ type: "text", text: reply + JSON.stringify(structured, null, 2) }], structuredContent: structured, ...(isError ? { isError: true } : {}) };
}

export async function runLiveMcp(env: NodeJS.ProcessEnv, input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stdout): Promise<void> {
  const write = (message: Json): void => { output.write(JSON.stringify(message) + "\n"); };
  const server = new TalosLiveMcp(env, write);
  const lines = createInterface({ input, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let message: RpcMessage;
    try { message = JSON.parse(line) as RpcMessage; }
    catch { write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); continue; }
    void server.handle(message).then(response => { if (response) write(response); });
  }
  server.close();
}
