import { wrapText } from "./terminal-text.js";

type Wrap = (text: string, width: number, wordWrap: boolean) => readonly string[];
interface Layout {
  readonly width: number;
  readonly blocks: readonly string[];
  readonly wrapped: ReadonlyMap<string, readonly string[]>;
  readonly lines: readonly string[];
}

export class SessionTranscriptLayout {
  private readonly sessions = new Map<string, Layout>();
  constructor(private readonly wrap: Wrap = wrapText) {}

  retain(ids: ReadonlySet<string>): void {
    for (const id of this.sessions.keys()) if (!ids.has(id)) this.sessions.delete(id);
  }

  lines(id: string, values: readonly string[], width: number): readonly string[] {
    const blocks = values.filter(Boolean);
    const cached = this.sessions.get(id);
    const previous = cached?.width === width ? cached : undefined;
    if (previous && blocks.length === previous.blocks.length && blocks.every((text, i) => text === previous.blocks[i])) {
      this.sessions.delete(id);
      this.sessions.set(id, previous);
      return previous.lines;
    }
    const wrapped = new Map<string, readonly string[]>();
    const lines: string[] = [];
    for (const text of blocks) {
      const rows = wrapped.get(text) ?? previous?.wrapped.get(text) ?? this.wrap(text, width, true);
      wrapped.set(text, rows);
      if (lines.length) lines.push("");
      for (const row of rows) lines.push(row);
    }
    this.sessions.delete(id);
    this.sessions.set(id, { width, blocks, wrapped, lines });
    if (this.sessions.size > 8) this.sessions.delete(this.sessions.keys().next().value!);
    return lines;
  }
}
