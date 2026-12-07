import type { Message } from "../core/types.js";
import { RoomMemory, formatRoomRecord, type RoomRecord } from "./room-memory.js";


export interface ScribeSubmission {
  readonly messages: readonly Message[];
  readonly namespace?: string;
  readonly createdAt: number;
}

class KingdomScribe {
  private readonly chains = new Map<string, Promise<unknown>>();

  constructor(
    private readonly sessionDir: string,
    private readonly storeId: string,
    private readonly fanout: number,
  ) {}

  private chainKey(): string {
    return `${this.sessionDir}::${this.storeId}`;
  }

  submitRoom(sub: ScribeSubmission): Promise<RoomRecord> {
    const key = this.chainKey();
    const prev = this.chains.get(key) ?? Promise.resolve();
    const next = prev.then(
      () => this.writeOne(sub),
      () => this.writeOne(sub),
    );
    this.chains.set(
      key,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  }

  private writeOne(sub: ScribeSubmission): RoomRecord {
    const mem = RoomMemory.open(this.sessionDir, this.storeId, this.fanout);
    return mem.appendRoomNamespaced(
      (id) => formatRoomRecord(id, sub.messages, sub.createdAt),
      sub.namespace,
    );
  }
}

const scribes = new Map<string, KingdomScribe>();

export function getKingdomScribe(sessionDir: string, storeId: string, fanout: number): KingdomScribe {
  const key = `${sessionDir}::${storeId}`;
  let s = scribes.get(key);
  if (!s) {
    s = new KingdomScribe(sessionDir, storeId, fanout);
    scribes.set(key, s);
  }
  return s;
}

export function _resetScribes(): void {
  scribes.clear();
}

export type { KingdomScribe };
