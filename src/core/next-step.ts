import {normalizePromptSuggestion} from "./prompt-suggestion.js";
import type {AgentEvent, EventSink} from "./types.js";
export interface NextSteps {readonly badge: string; readonly question: string; readonly hint?: string; readonly options: readonly {readonly label: string; readonly prompt: string}[]}
export function parseNextSteps(payload: string): NextSteps | undefined {
  if (payload.length > 16000) return;
  try {
    const row = JSON.parse(payload) as Record<string, unknown>;
    const clean = (value: unknown, max: number) => typeof value === "string" && value.trim().length <= max && !/[\x00-\x1f\x7f-\x9f]/.test(value) ? value.trim() : "";
    if (!row || !Array.isArray(row.options) || !row.options.length || row.options.length > 5) return;
    const badge = clean(row.badge, 80) || "Talos", question = clean(row.question, 600), hint = clean(row.hint, 320);
    const options = row.options.map(raw => {
      if (!raw || typeof raw !== "object") return;
      const label = clean(raw.label, 80), prompt = normalizePromptSuggestion(raw.prompt);
      return label && prompt ? {label, prompt} : undefined;
    });
    if (!question || options.some(option => !option)) return;
    return {badge, question, ...(hint ? {hint} : {}), options: options as {label: string; prompt: string}[]};
  } catch {return;}
}

export class NextStepStream {
  private pending = "";
  private tag: string | undefined;
  private payload = "";
  private oversized = false;
  private fence = false;
  private line = "";
  constructor(private readonly text: (text: string) => void, private readonly steps: (steps: NextSteps) => void) {}
  private emit(text: string): void {
    if (!text) return;
    this.text(text);
    const rows = (this.line + text).split("\n"); this.line = rows.pop()!.slice(-1000);
    for (const row of rows) if (/^\s*(?:```|~~~)/.test(row)) this.fence = !this.fence;
  }
  push(delta: string): void {
    this.pending += delta;
    while (this.pending) {
      if (this.tag) {
        const close = new RegExp(`</${this.tag}\\s*>`, "i").exec(this.pending);
        if (close) {
          this.payload += this.pending.slice(0, close.index);
          if (!this.oversized) {const parsed = parseNextSteps(this.payload); if (parsed) this.steps(parsed);}
          this.pending = this.pending.slice(close.index + close[0].length); this.tag = undefined; this.payload = ""; this.oversized = false;
          continue;
        }
        const keep = Math.min(32, this.pending.length);
        this.payload += this.pending.slice(0, -keep || undefined);
        if (this.payload.length > 16000) {this.payload = ""; this.oversized = true;}
        this.pending = this.pending.slice(-keep); return;
      }
      const open = /<(talos-next)\s*>/i.exec(this.pending);
      if (open) {
        this.emit(this.pending.slice(0, open.index));
        this.pending = this.pending.slice(open.index + open[0].length);
        if (this.fence) {this.emit(open[0]); continue;}
        this.tag = open[1]!.toLowerCase(); continue;
      }
      const start = this.pending.lastIndexOf("<");
      const suffix = start >= 0 ? this.pending.slice(start).toLowerCase() : "";
      if (suffix && ("<talos-next>".startsWith(suffix) || /^<talos-next\s*$/.test(suffix))) {
        this.emit(this.pending.slice(0, start)); this.pending = this.pending.slice(start); return;
      }
      this.emit(this.pending); this.pending = "";
    }
  }
  finish(): void {
    const partial = this.pending.length > 1 && "<talos-next>".startsWith(this.pending.toLowerCase());
    if (!this.tag && this.pending && !partial && !/^<talos(?:-next)?\s*$/i.test(this.pending)) this.emit(this.pending);
    this.pending = ""; this.tag = undefined; this.payload = ""; this.oversized = false; this.line = ""; this.fence = false;
  }
}
export function nextStepEventSink(sink: EventSink, sessionId: string): {sink: EventSink; finish(): void} {
  const filter = new NextStepStream(delta => sink({type: "text", delta}), steps => sink({type: "next_steps", sessionId, steps}));
  return {sink(event: AgentEvent) {if (event.type === "text") filter.push(event.delta); else {if (["turn_end", "done", "error", "tool_call"].includes(event.type)) filter.finish(); sink(event);}}, finish: () => filter.finish()};
}
export function projectNextSteps(text: string): {text: string; steps: NextSteps[]} {
  let visible = ""; const steps: NextSteps[] = [];
  const stream = new NextStepStream(delta => {visible += delta;}, value => steps.push(value)); stream.push(text); stream.finish();
  return {text: visible, steps};
}
