import { plainText } from "./terminal-text.js";

const MAX_TAIL = 8_000;
export const LIVE_OUTPUT_ROWS = 3;

export class LiveCommandOutput {
  private tail = "";

  constructor(private readonly startedAt: number = Date.now()) {}

  append(chunk: string): void { this.tail = (this.tail + chunk).slice(-MAX_TAIL); }

  elapsed(now: number = Date.now()): number { return Math.max(0, now - this.startedAt); }

  rows(count: number = LIVE_OUTPUT_ROWS): readonly string[] {
    return this.tail.replace(/\r\n/g, "\n").split("\n")
      .map(line => plainText(line.split("\r").filter(part => part.trim()).at(-1) ?? "").replace(/\t/g, "  ").trimEnd())
      .filter(Boolean).slice(-count);
  }
}
