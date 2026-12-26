export class ReceiveBuffer {
  private chunks: Buffer[] = [];
  private wanted = 0;
  private held = 0;

  get size(): number { return this.held; }

  add(chunk: Buffer): Buffer | undefined {
    this.chunks.push(chunk);
    this.held += chunk.length;
    if (this.held < this.wanted) return undefined;
    const whole = this.chunks.length === 1 ? this.chunks[0]! : Buffer.concat(this.chunks, this.held);
    this.keep(whole, 0);
    return whole;
  }

  keep(rest: Buffer, wanted: number): void {
    this.chunks = rest.length ? [rest] : [];
    this.held = rest.length;
    this.wanted = wanted;
  }
}
