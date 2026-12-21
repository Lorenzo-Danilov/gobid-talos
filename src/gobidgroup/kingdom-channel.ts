import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, appendFileSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { withLock, withLockSync } from "./file-lock.js";
import { consumeInbox, type InboxCursor, type KingdomMessage } from "./kingdom-bus.js";
import { createStatCache } from "./stat-cache.js";


const MAX_BOARD = 500;
const UNREAD_BOARD_FACTOR = 10;

export interface KingdomChannelOptions {
  readonly maxBoard?: number;
}

function busFile(sessionDir: string, kingdomId: string): string {
  return join(sessionDir, `${kingdomId}.kingdom.bus.jsonl`);
}

function cursorsFile(sessionDir: string, kingdomId: string): string {
  return join(sessionDir, `${kingdomId}.kingdom.cursors.json`);
}

function readBoard(file: string): KingdomMessage[] {
  if (!existsSync(file)) return [];
  let raw = "";
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  return parseBoard(raw);
}

const boardCache = createStatCache<readonly KingdomMessage[]>((raw) => Object.freeze(parseBoard(raw)), 64);

function parseBoard(raw: string): KingdomMessage[] {
  const out: KingdomMessage[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line) as Partial<KingdomMessage>;
      if (typeof o.seq === "number" && typeof o.from === "string" && typeof o.text === "string") {
        out.push({
          seq: o.seq,
          from: o.from,
          to: typeof o.to === "string" && o.to ? o.to : null,
          text: o.text,
          ts: typeof o.ts === "number" ? o.ts : 0,
        });
      }
    } catch {
    }
  }
  return out;
}

function readCursors(file: string): Record<string, InboxCursor> {
  if (!existsSync(file)) return Object.create(null);
  try {
    const o = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    const out: Record<string, InboxCursor> = Object.create(null);
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === "number") out[k] = { last: v };
      else if (v && typeof v === "object" && typeof (v as InboxCursor).last === "number") {
        const cursor = v as InboxCursor;
        out[k] = { last: cursor.last, seen: Array.isArray(cursor.seen) ? cursor.seen.filter(Number.isSafeInteger) : [] };
      }
    }
    return out;
  } catch {
    return Object.create(null);
  }
}

function alreadyRead(message: KingdomMessage, cursors: Readonly<Record<string, InboxCursor>>): boolean {
  const readBy = (cursor: InboxCursor | undefined): boolean => Boolean(cursor && (message.seq <= cursor.last || cursor.seen?.includes(message.seq)));
  return message.to !== null ? readBy(cursors[message.to])
    : Object.entries(cursors).every(([reader, cursor]) => reader === message.from || readBy(cursor));
}

function endsWithNewline(file: string): boolean {
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const size = fstatSync(fd).size;
    if (size === 0) return true;
    const buf = Buffer.alloc(1);
    return readSync(fd, buf, 0, 1, size - 1) < 1 || buf[0] === 0x0a;
  } catch {
    return true;
  } finally {
    if (fd !== undefined) try { closeSync(fd); } catch { }
  }
}

export class PersistentKingdomChannel {
  private readonly maxBoard: number;

  constructor(private readonly sessionDir: string, opts: KingdomChannelOptions = {}) {
    this.maxBoard = opts.maxBoard ?? MAX_BOARD;
  }

  post(kingdomId: string, from: string, to: string | null, text: string, ts: number): KingdomMessage {
    const file = busFile(this.sessionDir, kingdomId);
    mkdirSync(dirname(file), { recursive: true });
    return withLockSync(file, () => this.appendLocked(file, from, to, text, ts));
  }

  async postAsync(kingdomId: string, from: string, to: string | null, text: string, ts: number): Promise<KingdomMessage> {
    const file = busFile(this.sessionDir, kingdomId);
    mkdirSync(dirname(file), { recursive: true });
    return withLock(file, () => this.appendLocked(file, from, to, text, ts));
  }

  private appendLocked(file: string, from: string, to: string | null, text: string, ts: number): KingdomMessage {
    const board = readBoard(file);
    const seq = board.reduce((mx, m) => (m.seq > mx ? m.seq : mx), 0) + 1;
    const m: KingdomMessage = {
      seq,
      from,
      to: to && to.trim() ? to.trim() : null,
      text,
      ts,
    };
    const kept = this.pruned([...board, m], file);
    if (kept.length <= board.length) {
      writeFileSync(file, kept.map((x) => JSON.stringify(x)).join("\n") + "\n", "utf8");
    } else {
      appendFileSync(file, (endsWithNewline(file) ? "" : "\n") + JSON.stringify(m) + "\n", "utf8");
    }
    return m;
  }

  private pruned(board: readonly KingdomMessage[], file: string): readonly KingdomMessage[] {
    let excess = board.length - this.maxBoard;
    if (excess <= 0) return board;
    const cursors = readCursors(file.replace(/\.bus\.jsonl$/, ".cursors.json"));
    const forced = board.length - this.maxBoard * UNREAD_BOARD_FACTOR;
    return board.filter((message, index) => {
      if (excess <= 0 || index === board.length - 1 || index >= forced && !alreadyRead(message, cursors)) return true;
      excess -= 1;
      return false;
    });
  }

  inbox(kingdomId: string, me: string, filter?: (message: KingdomMessage) => boolean): KingdomMessage[] {
    const cfile = cursorsFile(this.sessionDir, kingdomId);
    mkdirSync(dirname(cfile), { recursive: true });
    return withLockSync(cfile, () => this.readLocked(kingdomId, cfile, me, filter));
  }

  async inboxAsync(kingdomId: string, me: string, filter?: (message: KingdomMessage) => boolean): Promise<KingdomMessage[]> {
    const cfile = cursorsFile(this.sessionDir, kingdomId);
    mkdirSync(dirname(cfile), { recursive: true });
    return withLock(cfile, () => this.readLocked(kingdomId, cfile, me, filter));
  }

  private readLocked(kingdomId: string, cfile: string, me: string, filter?: (message: KingdomMessage) => boolean): KingdomMessage[] {
    const board = readBoard(busFile(this.sessionDir, kingdomId));
    const cursors = readCursors(cfile);
    const read = consumeInbox(board, me, cursors[me] ?? { last: 0 }, filter);
    cursors[me] = read.cursor;
    writeFileSync(cfile, JSON.stringify(cursors), "utf8");
    return read.messages;
  }

  peekInbox(kingdomId: string, me: string): readonly KingdomMessage[] {
    return consumeInbox(boardCache.read(busFile(this.sessionDir, kingdomId)) ?? [], me,
      readCursors(cursorsFile(this.sessionDir, kingdomId))[me] ?? { last: 0 }).messages;
  }

  history(kingdomId: string): readonly KingdomMessage[] {
    return readBoard(busFile(this.sessionDir, kingdomId));
  }

  clear(kingdomId: string): void {
    for (const f of [busFile(this.sessionDir, kingdomId), cursorsFile(this.sessionDir, kingdomId)]) {
      try {
        rmSync(f, { force: true });
      } catch {
      }
    }
  }
}

const channels = new Map<string, PersistentKingdomChannel>();

export function getKingdomChannel(sessionDir: string, opts?: KingdomChannelOptions): PersistentKingdomChannel {
  let c = channels.get(sessionDir);
  if (!c) {
    c = new PersistentKingdomChannel(sessionDir, opts);
    channels.set(sessionDir, c);
  }
  return c;
}


import { kingdomBus, type KingdomBus } from "./kingdom-bus.js";

export interface KingdomBusLike {
  post(kingdomId: string, from: string, to: string | null, text: string, ts: number): KingdomMessage;
  inbox(kingdomId: string, me: string, filter?: (message: KingdomMessage) => boolean): KingdomMessage[];
  postAsync(kingdomId: string, from: string, to: string | null, text: string, ts: number): Promise<KingdomMessage>;
  inboxAsync(kingdomId: string, me: string, filter?: (message: KingdomMessage) => boolean): Promise<KingdomMessage[]>;
  peekInbox(kingdomId: string, me: string): readonly KingdomMessage[];
  history(kingdomId: string): readonly KingdomMessage[];
  clear(kingdomId: string): void;
}

export function kingdomIpcEnabled(env: NodeJS.ProcessEnv): boolean {
  const v = (env["TALOS_KINGDOM_IPC"] ?? "").trim().toLowerCase();
  if (v === "0" || v === "off" || v === "false" || v === "no") return false;
  return true;
}

export function resolveKingdomBus(
  env: NodeJS.ProcessEnv,
  sessionDir?: string,
): KingdomBusLike {
  if (sessionDir && kingdomIpcEnabled(env)) return getKingdomChannel(sessionDir);
  return kingdomBus;
}
