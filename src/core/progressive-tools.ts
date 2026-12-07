import { effectiveToolName } from "./effort.js";
import { isDeepStrictEqual } from "node:util";
import type { ToolCallPart, ToolResultPart } from "./types.js";

export class ProgressiveTools {
  private open = true;
  private tail: Promise<void> = Promise.resolve();
  private readonly entries = new Map<string, { call: ToolCallPart; result?: ToolResultPart }>();
  constructor(private readonly run: (call: ToolCallPart) => Promise<ToolResultPart>,
    private readonly publish: (result: ToolResultPart) => void) {}
  ready(call: ToolCallPart): void {
    if (!this.open) return;
    const name = effectiveToolName(call.name, call.input);
    if (!call.id || !["write_file", "edit_file"].includes(String(name)) || call.inputTruncatedChars || call.inputDegenerate
      || this.entries.size >= 32 || this.entries.has(call.id)) { this.open = false; return; }
    const entry: { call: ToolCallPart; result?: ToolResultPart } = { call: structuredClone(call) };
    this.entries.set(call.id, entry);
    this.tail = this.tail.then(async () => {
      try { entry.result = await this.run(entry.call); }
      catch (error) { entry.result = { type: "tool_result", callId: call.id, output: String(error), isError: true }; }
      this.publish(entry.result);
    });
    void this.tail.catch(() => {});
  }
  async settle(): Promise<void> { this.open = false; await this.tail; }
  has(id: string): boolean { return this.entries.has(id); }
  result(call: ToolCallPart): ToolResultPart | undefined {
    const entry = this.entries.get(call.id);
    if (!entry) return;
    if (!isDeepStrictEqual(entry.call, call)) throw new Error("La chiamata finale differisce dalla scrittura gia' ricevuta; esecuzione fermata senza ripeterla.");
    return entry.result;
  }
  journal(): { calls: ToolCallPart[]; results: ToolResultPart[] } {
    const entries = [...this.entries.values()].filter(entry => entry.result);
    return { calls: entries.map(entry => entry.call), results: entries.map(entry => entry.result!) };
  }
}
