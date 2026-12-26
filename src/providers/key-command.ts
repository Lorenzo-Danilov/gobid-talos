import { homedir } from "node:os";
import { basename, isAbsolute } from "node:path";
import { execFile } from "node:child_process";
import { userSettings } from "../core/user-settings.js";
import { recordOrEmpty } from "../core/values.js";
import type { CompletionRequest, ModelTurn, Provider, ProviderModel, TokenCountRequest } from "../core/types.js";
import { awaitModelDiscovery } from "./provider-models.js";

export interface KeyCommand { readonly program: string; readonly args: readonly string[]; readonly ttlMs: number }
export type RunKeyCommand = (program: string, args: readonly string[], env: NodeJS.ProcessEnv) => Promise<string>;

const TIMEOUT_MS = 60_000, DEFAULT_MINUTES = 60, MAX_MINUTES = 24 * 60;
const STORED_KEY = /^TALOS_\w+_API_KEYS?$/;
const REFUSED = /\b401\b/;

export function keyCommand(env: NodeJS.ProcessEnv, provider: string): KeyCommand | undefined {
  let commands: Record<string, unknown>;
  try { commands = recordOrEmpty(userSettings(env)["apiKeyCommands"]); } catch { return undefined; }
  if (!Object.hasOwn(commands, provider)) return undefined;
  const raw = recordOrEmpty(commands[provider]), words = raw["command"], minutes = Number(raw["ttlMinutes"] ?? DEFAULT_MINUTES);
  if (!Array.isArray(words) || !words.length || !words.every((word): word is string => typeof word === "string" && !word.includes("\0"))) return undefined;
  const [program = "", ...args] = words;
  if (!program.trim() || !isAbsolute(program) && /[\\/]/.test(program)) return undefined;
  return { program, args, ttlMs: Math.min(MAX_MINUTES, minutes >= 1 ? minutes : DEFAULT_MINUTES) * 60_000 };
}

const runProgram: RunKeyCommand = (program, args, env) => new Promise((resolve, reject) => {
  execFile(program, [...args], { env, cwd: homedir(), timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 64 * 1024, encoding: "utf8" }, (error, output) => {
    if (!error) { resolve(output); return; }
    const code = (error as NodeJS.ErrnoException).code;
    reject(new Error(error.killed ? "tempo scaduto" : code === "ENOENT" ? "programma non trovato" : typeof code === "number" ? `uscita con codice ${code}` : "non riuscito"));
  });
});

export class CommandKey {
  private current: { readonly key: string; readonly until: number } | undefined;
  private pending: Promise<string> | undefined;
  constructor(private readonly provider: string, private readonly command: KeyCommand, private readonly env: NodeJS.ProcessEnv,
    private readonly run: RunKeyCommand = runProgram, private readonly now: () => number = Date.now) {}

  get known(): string | undefined { return this.current && this.current.until > this.now() ? this.current.key : undefined; }

  async get(refused?: string): Promise<string> {
    const known = this.known;
    if (known && known !== refused) return known;
    this.pending ??= this.read().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async read(): Promise<string> {
    const env = Object.fromEntries(Object.entries(this.env).filter(([name]) => !STORED_KEY.test(name))), name = basename(this.command.program);
    let output: string;
    try { output = await this.run(this.command.program, this.command.args, env); }
    catch (error) { throw new Error(`La chiave di ${this.provider} non e' arrivata dal comando ${name}: ${error instanceof Error ? error.message : "non riuscito"}`); }
    const key = output.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? "";
    if (!/^[\x21-\x7e]{1,8192}$/.test(key)) throw new Error(`Il comando ${name} non ha stampato una chiave valida per ${this.provider}`);
    this.current = { key, until: this.now() + this.command.ttlMs };
    return key;
  }
}

const shared = new Map<string, CommandKey>();
export function commandKey(env: NodeJS.ProcessEnv, provider: string): CommandKey | undefined {
  const command = keyCommand(env, provider);
  if (!command) return undefined;
  const id = JSON.stringify([env["TALOS_CONFIG_DIR"] ?? "", provider, command]);
  const source = shared.get(id) ?? new CommandKey(provider, command, env);
  shared.set(id, source);
  return source;
}

export class CommandKeyProvider implements Provider {
  private inner: Provider;
  private key = "";
  constructor(private readonly source: CommandKey, private readonly build: (key: string) => Provider) { this.inner = build(""); }

  get id(): string { return this.inner.id; }
  get label(): string | undefined { return this.inner.label; }
  get models(): readonly string[] { return this.inner.models; }
  get supportsFastMode(): boolean { return this.inner.supportsFastMode === true; }
  get tokenCountFormat(): Provider["tokenCountFormat"] { return this.inner.tokenCountFormat; }
  get countTokens(): Provider["countTokens"] {
    return this.inner.countTokens ? async (request: TokenCountRequest) => (await this.ready(request.signal)).countTokens!(request) : undefined;
  }

  async listModels(signal: AbortSignal): Promise<readonly ProviderModel[] | undefined> {
    return this.source.known ? (await this.ready(signal)).listModels?.(signal) : undefined;
  }

  private async ready(signal: AbortSignal, refused?: string): Promise<Provider> {
    const key = await awaitModelDiscovery(this.source.get(refused), signal);
    if (key !== this.key) { this.key = key; this.inner = this.build(key); }
    return this.inner;
  }

  async complete(request: CompletionRequest): Promise<ModelTurn> {
    try {
      const turn = await (await this.ready(request.signal)).complete(request), used = this.key;
      if (turn.stopReason !== "error" || !REFUSED.test(turn.text)) return this.withoutKey(turn);
      const next = await this.ready(request.signal, used);
      return this.withoutKey(this.key === used ? turn : await next.complete(request));
    } catch (error) {
      request.signal.throwIfAborted();
      return { text: error instanceof Error ? error.message : "Chiave non disponibile", toolCalls: [], stopReason: "error" };
    }
  }

  private withoutKey(turn: ModelTurn): ModelTurn {
    return turn.stopReason === "error" && this.key && turn.text.includes(this.key) ? { ...turn, text: turn.text.replaceAll(this.key, "[chiave]") } : turn;
  }
}
