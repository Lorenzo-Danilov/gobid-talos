export interface KingdomMessage {
  readonly seq: number;
  readonly from: string;
  readonly to: string | null;
  readonly text: string;
  readonly ts: number;
}

const MAX_BOARD = 500;

export interface InboxCursor {
  readonly last: number;
  readonly seen?: readonly number[];
}

export function consumeInbox(
  board: readonly KingdomMessage[], me: string, cursor: InboxCursor,
  filter: (message: KingdomMessage) => boolean = () => true,
): { messages: KingdomMessage[]; cursor: InboxCursor } {
  const seen = new Set(cursor.seen ?? []);
  const unread = board.filter((message) => message.seq > cursor.last && !seen.has(message.seq)
    && message.from !== me && (message.to === null || message.to === me));
  const messages = unread.filter(filter);
  for (const message of messages) seen.add(message.seq);
  const remaining = unread.filter((message) => !seen.has(message.seq));
  const last = remaining.length ? remaining[0]!.seq - 1 : (board.at(-1)?.seq ?? cursor.last);
  const retained = new Set(board.map((message) => message.seq));
  return { messages, cursor: { last, seen: [...seen].filter((seq) => seq > last && retained.has(seq)) } };
}

export class KingdomBus {
  private readonly boards = new Map<string, KingdomMessage[]>();
  private readonly cursors = new Map<string, InboxCursor>();
  private seq = 0;

  post(kingdomId: string, from: string, to: string | null, text: string, ts: number): KingdomMessage {
    const m: KingdomMessage = { seq: (this.seq += 1), from, to: to && to.trim() ? to.trim() : null, text, ts };
    const board = this.boards.get(kingdomId) ?? [];
    board.push(m);
    if (board.length > MAX_BOARD) board.splice(0, board.length - MAX_BOARD);
    this.boards.set(kingdomId, board);
    return m;
  }

  postAsync(kingdomId: string, from: string, to: string | null, text: string, ts: number): Promise<KingdomMessage> {
    return Promise.resolve(this.post(kingdomId, from, to, text, ts));
  }

  inboxAsync(kingdomId: string, me: string, filter?: (message: KingdomMessage) => boolean): Promise<KingdomMessage[]> {
    return Promise.resolve(this.inbox(kingdomId, me, filter));
  }

  inbox(kingdomId: string, me: string, filter?: (message: KingdomMessage) => boolean): KingdomMessage[] {
    const board = this.boards.get(kingdomId) ?? [];
    const key = `${kingdomId}::${me}`;
    const read = consumeInbox(board, me, this.cursors.get(key) ?? { last: 0 }, filter);
    this.cursors.set(key, read.cursor);
    return read.messages;
  }

  peekInbox(kingdomId: string, me: string): readonly KingdomMessage[] {
    return consumeInbox(this.boards.get(kingdomId) ?? [], me,
      this.cursors.get(`${kingdomId}::${me}`) ?? { last: 0 }).messages;
  }

  history(kingdomId: string): readonly KingdomMessage[] {
    return this.boards.get(kingdomId) ?? [];
  }

  clear(kingdomId: string): void {
    this.boards.delete(kingdomId);
    for (const k of [...this.cursors.keys()]) if (k.startsWith(`${kingdomId}::`)) this.cursors.delete(k);
  }
}

export const kingdomBus = new KingdomBus();
