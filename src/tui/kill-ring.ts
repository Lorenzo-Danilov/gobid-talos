interface Draft { readonly text: string; readonly cursor: number }

export class KillRing {
  private text = "";
  private last: Draft | undefined;

  cut(before: Draft, after: Draft): void {
    const size = before.text.length - after.text.length;
    if (size <= 0) return;
    const removed = before.text.slice(after.cursor, after.cursor + size);
    const joined = this.last?.text === before.text && this.last.cursor === before.cursor;
    this.text = !joined ? removed : after.cursor < before.cursor ? removed + this.text : this.text + removed;
    this.last = after;
  }

  get value(): string { return this.text; }
}
