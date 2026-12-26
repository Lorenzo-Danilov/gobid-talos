import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  CoworkMessage,
  CoworkSession,
  CoworkWorkspace,
} from "./types.js";
import { CoworkError } from "./types.js";

export function defaultCoworkDir(env: NodeJS.ProcessEnv = process.env): string {
  return env["TALOS_COWORK_DIR"] ?? join(env["TALOS_HOME"] ?? join(homedir(), ".talos"), "cowork");
}

export function readJsonl<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  const out: T[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as T);
    } catch {
    }
  }
  return out;
}

function reduceById<T extends { id: string }>(entries: readonly T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const e of entries) map.set(e.id, e);
  return map;
}

export function withCoworkLock<T>(lockFile: string, fn: () => T, timeoutMs = 3000, staleMs = 10_000): T {
  const start = Date.now();
  for (;;) {
    try {
      writeFileSync(lockFile, String(process.pid), { flag: "wx" });
      break;
    } catch {
      try {
        if (existsSync(lockFile) && Date.now() - statSync(lockFile).mtimeMs > staleMs) {
          rmSync(lockFile, { force: true });
          continue;
        }
      } catch {
      }
      if (Date.now() - start > timeoutMs) {
        throw new CoworkError(`lock non acquisito: ${lockFile}`, "lock_timeout");
      }
      sleepBusy(15);
    }
  }
  try {
    return fn();
  } finally {
    try {
      rmSync(lockFile, { force: true });
    } catch {
    }
  }
}

function sleepBusy(ms: number): void {
  const end = Date.now() + ms;
  while (Date.now() < end) {
  }
}

export class CoworkStore {
  readonly baseDir: string;

  constructor(baseDir?: string, env: NodeJS.ProcessEnv = process.env) {
    this.baseDir = baseDir ?? defaultCoworkDir(env);
    mkdirSync(this.baseDir, { recursive: true });
  }

  private get workspacesFile(): string {
    return join(this.baseDir, "workspaces.jsonl");
  }

  private workspaceDir(workspaceId: string): string {
    return join(this.baseDir, workspaceId);
  }

  private sessionsFile(workspaceId: string): string {
    return join(this.workspaceDir(workspaceId), "sessions.jsonl");
  }

  private messagesFile(workspaceId: string, sessionId: string): string {
    return join(this.workspaceDir(workspaceId), "messages", `${sessionId}.jsonl`);
  }

  syncFile(workspaceId: string): string {
    return join(this.workspaceDir(workspaceId), "sync.jsonl");
  }


  listWorkspaces(includeArchived = false): CoworkWorkspace[] {
    const map = reduceById(readJsonl<CoworkWorkspace>(this.workspacesFile));
    return [...map.values()]
      .filter((w) => includeArchived || !w.archived)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getWorkspace(id: string): CoworkWorkspace | null {
    return reduceById(readJsonl<CoworkWorkspace>(this.workspacesFile)).get(id) ?? null;
  }

  requireWorkspace(id: string): CoworkWorkspace {
    const w = this.getWorkspace(id);
    if (!w) throw new CoworkError(`workspace ${id} inesistente`, "workspace_not_found");
    return w;
  }

  putWorkspace(ws: CoworkWorkspace): CoworkWorkspace {
    mkdirSync(this.workspaceDir(ws.id), { recursive: true });
    mkdirSync(join(this.workspaceDir(ws.id), "messages"), { recursive: true });
    withCoworkLock(this.workspacesFile + ".lock", () => {
      appendFileSync(this.workspacesFile, JSON.stringify(ws) + "\n", "utf8");
    });
    return ws;
  }


  listSessions(workspaceId: string, includeArchived = false): CoworkSession[] {
    const map = reduceById(readJsonl<CoworkSession>(this.sessionsFile(workspaceId)));
    return [...map.values()]
      .filter((s) => includeArchived || !s.archived)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getSession(workspaceId: string, sessionId: string): CoworkSession | null {
    return reduceById(readJsonl<CoworkSession>(this.sessionsFile(workspaceId))).get(sessionId) ?? null;
  }

  requireSession(workspaceId: string, sessionId: string): CoworkSession {
    const s = this.getSession(workspaceId, sessionId);
    if (!s) throw new CoworkError(`sessione ${sessionId} inesistente`, "session_not_found");
    return s;
  }

  putSession(session: CoworkSession): CoworkSession {
    const file = this.sessionsFile(session.workspaceId);
    mkdirSync(this.workspaceDir(session.workspaceId), { recursive: true });
    withCoworkLock(file + ".lock", () => {
      appendFileSync(file, JSON.stringify(session) + "\n", "utf8");
    });
    return session;
  }


  listMessages(workspaceId: string, sessionId: string): CoworkMessage[] {
    return readJsonl<CoworkMessage>(this.messagesFile(workspaceId, sessionId));
  }

  appendMessage(workspaceId: string, sessionId: string, msg: CoworkMessage): CoworkMessage {
    const file = this.messagesFile(workspaceId, sessionId);
    mkdirSync(join(this.workspaceDir(workspaceId), "messages"), { recursive: true });
    withCoworkLock(file + ".lock", () => {
      appendFileSync(file, JSON.stringify(msg) + "\n", "utf8");
    });
    return msg;
  }


  diskWorkspaceIds(): string[] {
    if (!existsSync(this.baseDir)) return [];
    return readdirSync(this.baseDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  }
}
