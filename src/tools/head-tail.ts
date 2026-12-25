const HEAD_SHARE = 0.4;

export function omittedMiddle(count: number): string {
  return `\n...[centro omesso: ${count} caratteri]...\n`;
}

function safeCut(text: string, index: number): number {
  const code = text.charCodeAt(index);
  return code >= 0xdc00 && code <= 0xdfff ? index + 1 : index;
}

export function keepEnds(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const head = safeCut(text, Math.floor(limit * HEAD_SHARE));
  const tail = safeCut(text, text.length - (limit - head));
  return text.slice(0, head) + omittedMiddle(tail - head) + text.slice(tail);
}

export class EndsBuffer {
  private head = "";
  private tail = "";
  private total = 0;

  constructor(private readonly limit: number) {}

  get truncated(): boolean { return this.total > this.limit; }

  push(chunk: string): void {
    this.total += chunk.length;
    const room = this.limit - this.head.length;
    this.head += chunk.slice(0, Math.max(0, room));
    this.tail = (this.tail + chunk).slice(-this.limit);
  }

  text(): string {
    if (!this.truncated) return this.head;
    const head = safeCut(this.head, Math.floor(this.limit * HEAD_SHARE));
    const tail = safeCut(this.tail, this.tail.length - (this.limit - head));
    return this.head.slice(0, head) + omittedMiddle(this.total - head - (this.tail.length - tail)) + this.tail.slice(tail);
  }
}
