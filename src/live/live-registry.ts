import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { talosConfigDir } from "../core/env-paths.js";
import { processAlive } from "../core/process-alive.js";

export interface LiveInstance {
  readonly id: string;
  readonly pid: number;
  readonly socket: string;
  readonly token: string;
  readonly cwd: string;
  readonly startedAt: number;
  readonly version: string;
}

const INSTANCE_ID = /^[a-f0-9-]{36}$/;
const MAX_SOCKET_PATH = 100;

export function liveDirectory(env: NodeJS.ProcessEnv): string {
  return env["TALOS_LIVE_DIR"]?.trim() || join(talosConfigDir(env), "live");
}

export function liveSocketPath(directory: string, id: string, platform = process.platform): string {
  if (platform === "win32") return `\\\\.\\pipe\\talos-live-${id}`;
  const path = join(directory, `${id}.sock`);
  return Buffer.byteLength(path) <= MAX_SOCKET_PATH ? path : join(tmpdir(), `talos-live-${process.getuid?.() ?? "user"}`, `${id}.sock`);
}

export function newLiveInstance(env: NodeJS.ProcessEnv, cwd: string, version: string, now = Date.now()): LiveInstance {
  const id = randomUUID();
  return { id, pid: process.pid, socket: liveSocketPath(liveDirectory(env), id), token: randomBytes(24).toString("hex"), cwd, startedAt: now, version };
}

function prepareDirectory(directory: string): void {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  try { chmodSync(directory, 0o700); } catch { }
}

function remove(path: string): void {
  try { unlinkSync(path); } catch { }
}

export function registerLiveInstance(instance: LiveInstance, env: NodeJS.ProcessEnv): () => void {
  const directory = liveDirectory(env);
  prepareDirectory(directory);
  if (!instance.socket.startsWith("\\\\")) prepareDirectory(dirname(instance.socket));
  const file = join(directory, `${instance.id}.json`);
  writeFileSync(file, JSON.stringify(instance), { encoding: "utf8", mode: 0o600 });
  return () => { remove(file); if (!instance.socket.startsWith("\\\\")) remove(instance.socket); };
}

function parseInstance(raw: string): LiveInstance | undefined {
  try {
    const value = JSON.parse(raw) as Partial<LiveInstance>;
    if (typeof value.id !== "string" || !INSTANCE_ID.test(value.id) || !Number.isInteger(value.pid) || typeof value.socket !== "string"
      || typeof value.token !== "string" || typeof value.cwd !== "string" || typeof value.startedAt !== "number") return undefined;
    return { id: value.id, pid: value.pid!, socket: value.socket, token: value.token, cwd: value.cwd, startedAt: value.startedAt, version: String(value.version ?? "") };
  } catch { return undefined; }
}

export function listLiveInstances(env: NodeJS.ProcessEnv, alive: (pid: number) => boolean = processAlive): readonly LiveInstance[] {
  const directory = liveDirectory(env);
  let names: string[];
  try { names = readdirSync(directory); } catch { return []; }
  const instances: LiveInstance[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const file = join(directory, name);
    let raw: string;
    try { raw = readFileSync(file, "utf8"); } catch { continue; }
    const instance = parseInstance(raw);
    if (!instance || instance.id !== name.slice(0, -5)) continue;
    if (!alive(instance.pid)) { remove(file); if (!instance.socket.startsWith("\\\\")) remove(instance.socket); continue; }
    instances.push(instance);
  }
  return instances.sort((a, b) => b.startedAt - a.startedAt);
}
