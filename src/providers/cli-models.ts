import {awaitModelDiscovery} from "./provider-models.js";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";


export type CliName = "claude" | "codex";

export interface CliModel {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
}

interface CacheEntry {
  readonly stamp: string;
  readonly account: string;
  readonly fetchedAt: number;
  readonly models: readonly CliModel[];
}

const QUERY_TIMEOUT_MS = 20_000;
export const CLI_MODELS_TTL_MS = 5 * 60_000;
const flights=new Map<string,Promise<readonly CliModel[]>>();
function accountIdentity(name:CliName,path:string,size:number):string|undefined{
  if(size>4*1024*1024)return undefined;
  try{
    const raw=JSON.parse(readFileSync(path,"utf8")) as Record<string,Record<string,unknown>|undefined>;
    const ids=name==='claude'?[raw?.["claudeAiOauth"]?.["accountUuid"],raw?.["claudeAiOauth"]?.["organizationUuid"]]:[raw?.["tokens"]?.["account_id"]];
    return typeof ids[0]==="string"&&ids[0]?'id:'+ids.map(id=>typeof id==="string"?id:"").join('/'):undefined;
  }catch{return undefined;}
}
export function cliModelAccountStamp(name:CliName,env:NodeJS.ProcessEnv):string{
  const home=env.HOME??env.USERPROFILE??homedir();
  const path=name==='claude'?join(env.CLAUDE_CONFIG_DIR??join(home,'.claude'),'.credentials.json'):join(env.CODEX_HOME??join(home,'.codex'),'auth.json');
  let stamp=path;try{const stat=statSync(path);stamp+=':'+(accountIdentity(name,path,stat.size)??stat.mtimeMs+':'+stat.size);}catch{}
  return createHash('sha256').update(stamp+'|'+(name==='claude'?env.CLAUDE_CODE_OAUTH_TOKEN??'':env.CODEX_API_KEY??'')).digest('hex');
}

function cachePath(env: NodeJS.ProcessEnv): string | null {
  if (env["TALOS_NO_GLOBAL_CONFIG"] === "1" || env["TALOS_DISABLE_CLI_MODELS"] === "1") return null;
  return join(talosConfigDir(env), "cli-models.json");
}

export function findCli(name: CliName, env: NodeJS.ProcessEnv): { readonly executable: string; readonly stamp: string } | null {
  const names = process.platform === "win32" ? [`${name}.exe`, `${name}.cmd`] : [name];
  for (const directory of String(env["PATH"] ?? env["Path"] ?? "").split(delimiter)) {
    if (!directory || !isAbsolute(directory)) continue;
    for (const file of names) {
      const candidate = join(directory, file);
      if (!existsSync(candidate)) continue;
      try {
        const real = realpathSync(candidate);
        return { executable: candidate, stamp: `${real}@${statSync(real).mtimeMs}` };
      } catch {
      }
    }
  }
  return null;
}

function readCache(env: NodeJS.ProcessEnv): Partial<Record<CliName, CacheEntry>> {
  const path = cachePath(env);
  if (!path || !existsSync(path)) return {};
  try {
    if(statSync(path).size>16*1024*1024)return {};
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Partial<Record<CliName, CacheEntry>> : {};
  } catch {
    return {};
  }
}

export function cachedCliModels(name: CliName, env: NodeJS.ProcessEnv, options:{allowStale?:boolean}={}): readonly CliModel[] | undefined {
  if (!cachePath(env)) return undefined;
  const cli = findCli(name, env);
  const entry = readCache(env)[name];
  if (!cli || !entry || entry.stamp !== cli.stamp || entry.account!==cliModelAccountStamp(name,env)||!options.allowStale&&(!Number.isFinite(entry.fetchedAt)||Date.now()-entry.fetchedAt>=CLI_MODELS_TTL_MS||entry.fetchedAt>Date.now()+60000)) return undefined;
  const models = Array.isArray(entry.models) ? entry.models.filter((model) => typeof model?.id === "string" && model.id && typeof model.label === "string") : [];
  return Array.isArray(entry.models)&&(models.length||entry.models.length===0)?models:undefined;
}

export function claudeModelsFromInitialize(models: unknown): CliModel[] {
  const out = new Map<string, CliModel>();
  for (const raw of Array.isArray(models) ? models : []) {
    if(!raw||typeof raw!=="object"||Array.isArray(raw))continue;
    const row = raw as Record<string, unknown>;
    if (row["value"] === "default") continue;
    const id = String(row["resolvedModel"] || row["value"] || "").trim();
    if (!id || id.length>256||/[\s\x00-\x1f\x7f-\x9f]/.test(id)||out.has(id)) continue;
    const label = String(row["displayName"] || id).trim();
    const description = String(row["description"] ?? "").trim();
    out.set(id, { id, label, ...(description ? { description } : {}) });
  }
  for(const raw of Array.isArray(models)?models:[]){
    if(!raw||typeof raw!=="object")continue;
    const row=raw as Record<string,unknown>,id=row.resolvedModel;
    if(row.value==='default'&&typeof id==='string'&&id.startsWith('claude-')&&id.length<=256&&!/[\s\x00-\x1f\x7f-\x9f]/.test(id)&&!out.has(id))out.set(id,{id,label:id});
  }
  return [...out.values()];
}

export function codexModelsFromList(data: unknown): CliModel[] {
  const out = new Map<string, CliModel>();
  for (const raw of Array.isArray(data) ? data : []) {
    if(!raw||typeof raw!=="object"||Array.isArray(raw))continue;
    const row = raw as Record<string, unknown>;
    if (row["hidden"] === true) continue;
    const id = String(row["model"] || row["id"] || "").trim();
    if (!id || id.length>256||/[\s\x00-\x1f\x7f-\x9f]/.test(id)||out.has(id)) continue;
    const label = String(row["displayName"] || id).trim();
    const description = String(row["description"] ?? "").trim();
    out.set(id, { id, label, ...(description ? { description } : {}) });
  }
  return [...out.values()];
}

function queryCli(executable: string, args: readonly string[], requests: readonly unknown[], pick: (message: Record<string, unknown>) => unknown, env: NodeJS.ProcessEnv, timeoutMs: number, signal?:AbortSignal): Promise<unknown> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const child = spawn(executable, [...args], {
      env, cwd: tmpdir(), stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
      shell: process.platform === "win32" && executable.toLowerCase().endsWith(".cmd"),
    });
    let buffer = "";
    let settled = false;
    const finish = (error: Error | null, value?: unknown): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);signal?.removeEventListener("abort",abort);
      child.kill();
      if (error) reject(error); else resolve(value);
    };
    const abort=()=>finish(new Error("Model discovery cancelled"));
    const timer = setTimeout(() => finish(new Error(`${executable} did not answer in time`)), timeoutMs);
    signal?.addEventListener("abort",abort,{once:true});if(signal?.aborted)abort();
    child.on("error", (error) => finish(error));
    child.on("close", () => finish(new Error(`${executable} exited before answering`)));
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      if(Buffer.byteLength(buffer)>8*1024*1024){finish(new Error("CLI model response exceeds 8 MiB"));return;}
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith("{")) continue;
        try {
          const value = pick(JSON.parse(line) as Record<string, unknown>);
          if (value !== undefined) finish(null, value);
        } catch {
        }
      }
    });
    child.stdin.on("error", () => { });
    child.stdin.write(requests.map((request) => JSON.stringify(request)).join("\n") + "\n");
  });
}

async function queryClaudeModels(executable: string, env: NodeJS.ProcessEnv, timeoutMs: number, signal?:AbortSignal): Promise<CliModel[]> {
  const response = await queryCli(executable, ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"],
    [{ type: "control_request", request_id: "talos-models", request: { subtype: "initialize" } }],
    (message) => {
      const body = message["response"] as Record<string, unknown> | undefined;
      return message["type"] === "control_response" && body?.["request_id"] === "talos-models" ? body : undefined;
    }, env, timeoutMs,signal) as Record<string, unknown>;
  if (response["subtype"] !== "success") throw new Error(String(response["error"] ?? "Claude Code initialize failed"));
  const models=(response["response"] as Record<string, unknown> | undefined)?.["models"];if(!Array.isArray(models))throw new Error("Claude Code returned no model inventory");
  return claudeModelsFromInitialize(models);
}

async function queryCodexModels(executable: string, env: NodeJS.ProcessEnv, timeoutMs: number, signal?:AbortSignal): Promise<CliModel[]> {
  const response = await queryCli(executable, ["app-server"], [
    { id: 1, method: "initialize", params: { clientInfo: { name: "talos", version: "1" } } },
    { method: "initialized" },
    { id: 2, method: "model/list", params: {} },
  ], (message) => message["id"] === 2 ? message : undefined, env, timeoutMs,signal) as Record<string, unknown>;
  if (response["error"]) throw new Error(JSON.stringify(response["error"]));
  const models=(response["result"] as Record<string, unknown> | undefined)?.["data"];if(!Array.isArray(models))throw new Error("Codex returned no model inventory");
  return codexModelsFromList(models);
}

export async function refreshCliModels(env: NodeJS.ProcessEnv, options: { readonly timeoutMs?: number; readonly force?: boolean;readonly names?:readonly CliName[];readonly signal?:AbortSignal } = {}): Promise<Partial<Record<CliName,readonly CliModel[]>>> {
  const path = cachePath(env);
  if (!path) return {};
  options.signal?.throwIfAborted();
  const timeoutMs = options.timeoutMs ?? QUERY_TIMEOUT_MS;
  const queries: Record<CliName, typeof queryClaudeModels> = { claude: queryClaudeModels, codex: queryCodexModels };
  const updates = await Promise.all((options.names??Object.keys(queries) as CliName[]).map(async (name) => {
    const cached=cachedCliModels(name,env);
    if (!options.force && cached) return [name,cached] as const;
    const cli = findCli(name, env);
    if (!cli) return null;
    const account=cliModelAccountStamp(name,env),key=path+':'+name+':'+cli.stamp+':'+account;
    let pending=flights.get(key);
    if(!pending){
      pending=queries[name](cli.executable,env,timeoutMs,options.signal);flights.set(key,pending);
      void pending.finally(()=>{if(flights.get(key)===pending)flights.delete(key);}).catch(()=>{});
    }
    try {
      const models = await (options.signal?awaitModelDiscovery(pending,options.signal):pending);
      options.signal?.throwIfAborted();
      if(account!==cliModelAccountStamp(name,env))return null;
      const entry={stamp:cli.stamp,account,fetchedAt:Date.now(),models};
      try{mkdirSync(dirname(path),{recursive:true});writeFileSync(path,JSON.stringify({...readCache(env),[name]:entry},null,2)+'\n',{mode:0o600});}catch{}
      return [name,models] as const;
    } catch {
      if(options.signal?.aborted)throw options.signal.reason;
      const fallback=cachedCliModels(name,env,{allowStale:true});return fallback?[name,fallback] as const:null;
    }
  }));
  return Object.fromEntries(updates.filter(update=>update!==null));
}
