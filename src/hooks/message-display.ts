import { randomUUID } from "node:crypto";
import type { HookHost } from "./scoped.js";
export class MessageDisplay {
  private buffer = "";
  private index = 0;
  private received = false;
  private queue: Promise<void> = Promise.resolve();
  private readonly messageId = randomUUID();
  constructor(private readonly host: HookHost, private readonly sessionId: string, private readonly turnId: string,
    private readonly signal: AbortSignal, private readonly streaming: boolean, private readonly write: (text: string) => void) {}
  push(delta: string): void {
    this.received = true; this.buffer += delta;
    if (!this.streaming) return;
    const end = this.buffer.lastIndexOf("\n"); if (end < 0) return;
    const text = this.buffer.slice(0, end + 1); this.buffer = this.buffer.slice(end + 1); this.enqueue(text, false);
  }
  private enqueue(delta: string, final: boolean): void {
    const index = this.index++;
    this.queue = this.queue.then(async () => {
      let display = delta;
      try {
        const outputs = await this.host.emit("message_display", { session_id: this.sessionId, turn_id: this.turnId,
          message_id: this.messageId, index, final, delta, signal: this.signal });
        for (const output of outputs) if (typeof output.displayContent === "string") display = output.displayContent;
      } catch { }
      if (display) this.write(display);
    });
  }
  async finish(fallback = ""): Promise<void> {
    if (!this.received && fallback) this.buffer = fallback;
    if (this.received || this.buffer) this.enqueue(this.buffer, true);
    this.buffer = "";
    await this.queue;
  }
}
