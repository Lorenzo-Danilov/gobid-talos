import type { CompletionRequest, ModelTurn, Provider } from "../core/types.js";


const INVISIBLE = /[\p{Cf}\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u;
const INVISIBLE_RUN = 16;
const VISIBLE_LOOP_CHARS = 8000;
const MAX_PERIOD = 64;
const CONTEXT_CHARS = 120;

export function describeChar(ch: string): string {
  const code = `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
  return INVISIBLE.test(ch) ? `${code} (carattere invisibile)` : `${code} "${ch}"`;
}

export function escapeInvisible(text: string): string {
  return text.replace(new RegExp(INVISIBLE.source, "gu"), ch => `\\u{${ch.codePointAt(0)!.toString(16)}}`);
}

export interface LoopFinding {
  readonly what: string;
  readonly before: string;
  readonly keep: number;
}

export class LoopDetector {
  private text = "";
  private lastChar = "";
  private run = 0;
  private checkedAt = 0;

  feed(chunk: string): LoopFinding | null {
    for (const ch of chunk) {
      this.text += ch;
      if (ch === this.lastChar) this.run += 1;
      else { this.lastChar = ch; this.run = 1; }
      if (INVISIBLE.test(ch) && this.run >= INVISIBLE_RUN) {
        return this.finding(`${describeChar(ch)} ripetuto ${this.run} volte di fila`, this.text.length - this.run * ch.length);
      }
    }
    if (this.text.length >= VISIBLE_LOOP_CHARS && this.text.length - this.checkedAt >= 512) {
      this.checkedAt = this.text.length;
      const period = this.periodOfTail();
      if (period) {
        const unit = this.text.slice(-period);
        return this.finding(`frammento di ${period} caratteri ripetuto senza fine: ${JSON.stringify(escapeInvisible(unit.slice(0, 40)))}`,
          this.text.length - VISIBLE_LOOP_CHARS);
      }
    }
    return null;
  }

  private periodOfTail(): number | null {
    const s = this.text;
    const start = s.length - VISIBLE_LOOP_CHARS;
    for (let p = 1; p <= MAX_PERIOD; p += 1) {
      let ok = true;
      for (let i = s.length - 1; i >= start + p; i -= 1) {
        if (s.charCodeAt(i) !== s.charCodeAt(i - p)) { ok = false; break; }
      }
      if (ok) return p;
    }
    return null;
  }

  private finding(what: string, keep: number): LoopFinding {
    const valid = this.text.slice(0, Math.max(0, keep));
    return { what, before: escapeInvisible(valid.slice(-CONTEXT_CHARS)), keep: valid.length };
  }

  valid(keep: number): string { return this.text.slice(0, keep); }
}

export class LoopGuardProvider implements Provider {
  constructor(private readonly inner: Provider) {}
  underlyingProvider(): Provider { return this.inner; }
  get listModels():Provider["listModels"]{return this.inner.listModels?.bind(this.inner);}
  get modelsSource():Provider["modelsSource"]{return this.inner.modelsSource;}
  get countTokens(): Provider["countTokens"] { return this.inner.countTokens?.bind(this.inner); }
  get tokenCountFormat(): Provider["tokenCountFormat"] { return this.inner.tokenCountFormat; }

  get id(): string { return this.inner.id; }
  get label(): string | undefined { return this.inner.label; }
  get models(): readonly string[] { return this.inner.models; }
  get modelLabels(): Provider["modelLabels"] { return this.inner.modelLabels; }
  get supportsFastMode(): boolean { return this.inner.supportsFastMode === true; }

  async complete(req: CompletionRequest): Promise<ModelTurn> {
    const controller = new AbortController();
    const signal = AbortSignal.any([req.signal, controller.signal]);
    const text = new LoopDetector();
    const reasoning = new LoopDetector();
    const args = new Map<string, { readonly name: string; readonly detector: LoopDetector }>();
    type Where = "text" | "reasoning" | { readonly id: string; readonly name: string };
    let loop: { readonly finding: LoopFinding; readonly where: Where } | undefined;
    const stop = (finding: LoopFinding | null, where: Where): boolean => {
      if (loop) return true;
      if (!finding) return false;
      loop = { finding, where };
      controller.abort(new Error("generazione degenerata"));
      return true;
    };
    let turn: ModelTurn | undefined;
    let failure: unknown;
    try {
      turn = await this.inner.complete({
        ...req,
        signal,
        onDelta: chunk => { if (!stop(text.feed(chunk), "text")) req.onDelta?.(chunk); },
        onReasoning: chunk => { if (!stop(reasoning.feed(chunk), "reasoning")) req.onReasoning?.(chunk); },
        onToolDelta: event => {
          const entry = args.get(event.id) ?? { name: event.name, detector: new LoopDetector() };
          args.set(event.id, entry);
          if (!stop(entry.detector.feed(event.delta), { id: event.id, name: event.name || entry.name })) req.onToolDelta?.(event);
        },
      });
    } catch (error) {
      failure = error;
    }
    if (!loop) {
      if (failure !== undefined) throw failure;
      return turn!;
    }
    const { finding, where } = loop as { readonly finding: LoopFinding; readonly where: Where };
    const note = `generazione interrotta: ${finding.what}. Prima del ciclo: ${JSON.stringify(finding.before)}`;
    if (typeof where === "object") {
      return { text: text.valid(Number.MAX_SAFE_INTEGER), stopReason: "tool_use", ...(turn?.usage ? { usage: turn.usage } : {}),
        toolCalls: [{ type: "tool_call", id: where.id, name: where.name, input: {}, inputDegenerate: note }] };
    }
    const kept = text.valid(where === "text" ? finding.keep : Number.MAX_SAFE_INTEGER);
    return { text: `${kept}

[${note}]`, toolCalls: [], stopReason: "error", ...(turn?.usage ? { usage: turn.usage } : {}) };
  }
}

export function withLoopGuard(provider: Provider): Provider {
  return provider instanceof LoopGuardProvider ? provider : new LoopGuardProvider(provider);
}
