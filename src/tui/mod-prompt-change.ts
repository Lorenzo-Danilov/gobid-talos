import type { MiddlewareRegistry } from "../extensions/middleware.js";

export interface PromptChange { readonly text: string; readonly cursor: number; readonly origin: Readonly<Record<string, string>> }

export class LatestModEvent<T extends object> {
  private latest: T | undefined;
  private running = false;
  constructor(private readonly registry: MiddlewareRegistry, private readonly event: string, private readonly lifetime: AbortSignal) {}

  readonly push = (input: T): void => {
    if (this.lifetime.aborted || !this.registry.has(this.event)) return;
    this.latest = input;
    if (!this.running) void this.drain();
  };

  private async drain(): Promise<void> {
    this.running = true;
    try {
      while (this.latest && !this.lifetime.aborted) {
        const input = this.latest; this.latest = undefined;
        const signal = AbortSignal.any([this.lifetime, AbortSignal.timeout(5000)]);
        await this.registry.dispatch(this.event, structuredClone(input) as Record<string, unknown>, async () => undefined, { signal }).catch(() => {});
      }
    } finally { this.running = false; }
  }
}

export class PromptChangeFeed extends LatestModEvent<PromptChange> {
  constructor(registry: MiddlewareRegistry, lifetime: AbortSignal) { super(registry, "prompt.change", lifetime); }
}
