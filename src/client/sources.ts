import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Talos, TalosError, installedTalos, type TalosOptions } from "./client.js";
import { Enterprise } from "./enterprise.js";

export interface TalosSource { readonly name: string; readonly url?: string; readonly token?: string; readonly tokenEnv?: string; readonly home?: string }
export interface OpenSource { readonly name: string; readonly url: string; readonly token: string }
export interface SourcesOptions { readonly command?: readonly string[]; readonly env?: NodeJS.ProcessEnv; readonly startTimeoutMs?: number }
export interface DashboardOptions { readonly port?: number; readonly open?: boolean; readonly readOnly?: boolean }
export interface Dashboard { readonly url: string; close(): Promise<void> }
export type Outcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string; readonly code?: string };

const SECRETS = ["TALOS_BACKEND_ADMIN_TOKEN", "TALOS_BACKEND_MANAGE_TOKEN", "TALOS_DASHBOARD_SOURCES"];
const PLACES = ["TALOS_CONFIG_DIR", "TALOS_HOME", "TALOS_SESSION_DIR", "TALOS_MEMORY_DIR", "TALOS_COWORK_DIR"];
const FIELDS = ["name", "url", "token", "tokenEnv", "home"], KEPT_ERROR = 2000, CLOSE_MS = 10_000;

export const sourceId = (name: string): string => name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function checkSources(value: unknown, secrets = true): readonly TalosSource[] {
  if (!Array.isArray(value) || !value.length) throw new TalosError("Le fonti sono un elenco con almeno un Talos", "SOURCES");
  const seen = new Set<string>();
  return value.map((item: unknown) => {
    const source = item as TalosSource;
    if (!item || typeof item !== "object" || typeof source.name !== "string" || !sourceId(source.name)) throw new TalosError("Ogni fonte ha bisogno di un nome", "SOURCES");
    const { name, url, token, tokenEnv, home } = source, id = sourceId(name), wrong = (reason: string): never => { throw new TalosError(`Fonte "${name}": ${reason}`, "SOURCES"); };
    const extra = Object.keys(item).find(key => !FIELDS.includes(key));
    if (extra) wrong(`campo sconosciuto ${extra}`);
    if (seen.has(id)) wrong("un'altra fonte ha gia' questo nome");
    seen.add(id);
    if ([url, token, tokenEnv, home].some(field => field !== undefined && (typeof field !== "string" || !field))) wrong("i campi sono testi non vuoti");
    if (token && !secrets) wrong("non scrivere il token nel file: indica in tokenEnv la variabile che lo contiene");
    if (url && home) wrong("usa url per un Talos gia' avviato oppure home per uno di questo computer");
    if (!url && (token || tokenEnv)) wrong("il token serve solo insieme a url");
    if (url && !token && !tokenEnv) wrong("manca token o tokenEnv");
    return source;
  });
}

const expanded = (path: string): string => resolve(/^~(?=$|[/\\])/.test(path) ? homedir() + path.slice(1) : path);

export function readSources(env: NodeJS.ProcessEnv = process.env, file?: string): readonly TalosSource[] {
  const path = file ? expanded(file) : join(env["TALOS_CONFIG_DIR"] || join((process.platform === "win32" ? env["USERPROFILE"] : env["HOME"]) || homedir(), ".talos"), "sources.json");
  let text: string;
  try { text = readFileSync(path, "utf8"); }
  catch (error) {
    if (!file && (error as NodeJS.ErrnoException).code === "ENOENT") return [{ name: "Questo computer" }];
    throw new TalosError(`Non riesco a leggere ${path}`, "SOURCES");
  }
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new TalosError(`${path} non e' un JSON valido`, "SOURCES"); }
  return checkSources(value, false);
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise(done => child.once("exit", done)), timer = setTimeout(() => child.kill("SIGKILL"), CLOSE_MS);
  child.stdin?.end();
  await exited;
  clearTimeout(timer);
}

export class Sources {
  private readonly list: readonly TalosSource[];
  private readonly env: NodeJS.ProcessEnv;
  private readonly opened = new Map<string, Promise<OpenSource>>();
  private readonly children = new Set<ChildProcess>();
  private checked?: Promise<void>;
  private closed = false;

  constructor(from?: readonly TalosSource[] | string, private readonly options: SourcesOptions = {}) {
    this.env = options.env ?? process.env;
    this.list = from === undefined || typeof from === "string" ? readSources(this.env, from) : checkSources(from);
  }

  get names(): readonly string[] { return this.list.map(({ name }) => name); }

  async get(name?: string): Promise<Enterprise> {
    const { url, token } = await this.open(name);
    return new Enterprise({ url, token });
  }

  open(name?: string): Promise<OpenSource> {
    let source: TalosSource;
    try { source = this.find(name); } catch (error) { return Promise.reject(error); }
    const known = this.opened.get(source.name);
    if (known) return known;
    const opening = source.url ? this.reach(source, source.url) : this.start(source);
    this.opened.set(source.name, opening);
    opening.catch(() => this.opened.delete(source.name));
    return opening;
  }

  talos(name?: string, options: TalosOptions = {}): Talos {
    const source = this.find(name);
    if (source.url) throw new TalosError(`Fonte "${source.name}": su un Talos remoto si usa get, non talos`, "SOURCES");
    return new Talos({ ...options, ...(this.options.command && !options.command ? { command: this.options.command } : {}), env: { ...this.options.env, ...this.placeOf(source), ...options.env } });
  }

  async callAll<T = Readonly<Record<string, unknown>>>(operation: string, fields: Readonly<Record<string, unknown>> = {}): Promise<Readonly<Record<string, Outcome<T>>>> {
    return Object.fromEntries(await Promise.all(this.names.map(async (name): Promise<readonly [string, Outcome<T>]> => {
      try { return [name, { ok: true, value: await (await this.get(name)).call<T>(operation, fields) }]; }
      catch (error) { return [name, { ok: false, error: error instanceof Error ? error.message : String(error), ...(error instanceof TalosError && error.code ? { code: error.code } : {}) }]; }
    })));
  }

  async dashboard({ port, open = true, readOnly = false }: DashboardOptions = {}): Promise<Dashboard> {
    const list = this.list.map(source => source.url ? { name: source.name, url: source.url, token: this.tokenOf(source) } : source);
    const [child, url] = await this.launch(["dashboard", "--with-parent", ...(open ? [] : ["--no-open"]), ...(readOnly ? ["--read-only"] : []), ...(port ? ["--port", String(port)] : [])], { TALOS_DASHBOARD_SOURCES: JSON.stringify(list) });
    return { url, close: () => this.end(child) };
  }

  async close(): Promise<void> {
    this.closed = true;
    this.opened.clear();
    await Promise.all([...this.children].map(child => this.end(child)));
  }

  private find(name = this.list[0]!.name): TalosSource {
    const source = this.list.find(item => item.name === name);
    if (!source) throw new TalosError(`Fonte sconosciuta: ${name}`, "SOURCES");
    return source;
  }

  private tokenOf({ name, token, tokenEnv }: TalosSource): string {
    const found = token ?? this.env[tokenEnv ?? ""];
    if (!found) throw new TalosError(`Fonte "${name}": la variabile ${tokenEnv} e' vuota`, "TOKEN");
    return found;
  }

  private placeOf({ home }: TalosSource): Readonly<Record<string, string | undefined>> {
    if (!home) return {};
    return { HOME: expanded(home), USERPROFILE: expanded(home), ...Object.fromEntries(PLACES.map(name => [name, undefined])) };
  }

  private async reach(source: TalosSource, url: string): Promise<OpenSource> {
    const token = this.tokenOf(source);
    new Enterprise({ url, token });
    return { name: source.name, url: url.replace(/\/+$/, ""), token };
  }

  private async start(source: TalosSource): Promise<OpenSource> {
    const token = randomBytes(32).toString("hex");
    const [child, url] = await this.launch(["enterprise", "serve", "--with-parent"], { ...this.placeOf(source), TALOS_BACKEND_MANAGE_TOKEN: token, TALOS_BACKEND_HOST: "127.0.0.1", TALOS_BACKEND_PORT: "0" });
    child.once("exit", () => this.opened.delete(source.name));
    return { name: source.name, url, token };
  }

  private async launch(args: readonly string[], extra: NodeJS.ProcessEnv): Promise<readonly [ChildProcess, string]> {
    await (this.checked ??= this.checkVersion());
    const child = this.spawn(args, extra), line = await this.firstLine(child);
    try { return [child, (JSON.parse(line) as { readonly url: string }).url]; }
    catch { await this.end(child); throw new TalosError(`Risposta inattesa da Talos: ${line}`, "PROTOCOL"); }
  }

  private async checkVersion(): Promise<void> {
    const child = this.spawn(["enterprise", "--help"], {});
    child.stdin?.end();
    let text = "";
    child.stdout?.setEncoding("utf8").on("data", (part: string) => { text += part; });
    child.stderr?.resume();
    const timer = setTimeout(() => child.kill("SIGKILL"), this.options.startTimeoutMs ?? 60_000);
    const failure = await new Promise<string>(done => { child.once("error", error => done(error.message)); child.once("close", () => done("")); });
    clearTimeout(timer);
    if (failure) throw new TalosError(`Talos non parte: ${failure}`, "START");
    if (!text.includes("--with-parent")) throw new TalosError("Questa versione di Talos e' troppo vecchia: aggiorna con talos update", "PROTOCOL");
  }

  private spawn(args: readonly string[], extra: NodeJS.ProcessEnv): ChildProcess {
    if (this.closed) throw new TalosError("Le fonti sono state chiuse", "CLOSED");
    const [program, ...given] = this.options.command ?? installedTalos();
    if (!program) throw new TalosError("command non puo' essere vuoto");
    const clean = Object.fromEntries(Object.entries(this.env).filter(([name]) => !SECRETS.includes(name)));
    const child = spawn(program, [...given, ...args], { env: { ...clean, ...extra }, stdio: "pipe", windowsHide: true });
    child.stdin.on("error", () => {});
    this.children.add(child);
    const forget = (): void => { this.children.delete(child); };
    child.once("exit", forget);
    child.once("error", forget);
    return child;
  }

  private async end(child: ChildProcess): Promise<void> { await stopChild(child); this.children.delete(child); }

  private firstLine(child: ChildProcess): Promise<string> {
    let failure = "";
    child.stderr!.setEncoding("utf8").on("data", (text: string) => { failure = (failure + text).slice(-KEPT_ERROR); });
    return new Promise((done, reject) => {
      const timer = setTimeout(() => { void this.end(child); reject(new TalosError("Talos non e' partito in tempo", "TIMEOUT")); }, this.options.startTimeoutMs ?? 60_000);
      const failed = (reason: string): void => { clearTimeout(timer); reject(new TalosError(`Talos non parte: ${failure.trim() || reason}`, "START")); };
      createInterface({ input: child.stdout! }).once("line", line => { clearTimeout(timer); done(line); });
      child.once("error", error => failed(error.message));
      child.once("close", code => failed(`uscito con codice ${code}`));
    });
  }
}
