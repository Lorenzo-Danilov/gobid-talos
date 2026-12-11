import type { MiddlewareRegistry } from "../extensions/middleware.js";
import type { ToolContext } from "../core/types.js";
import type { TuiTheme } from "./branding.js";
import { ModChatRender } from "./mod-chat-render.js";
import { subscribeModUiInvalidation } from "../plugins/mod-above-prompt.js";

type Data = Record<string, unknown>;
export interface ModSiteResult { readonly lines?: readonly string[]; readonly props?: Data }
interface Entry { readonly key: string; readonly result?: ModSiteResult; readonly pending: boolean }

export class ModSiteCache {
  private readonly entries = new Map<string, Entry>();
  private generation = 0;
  constructor(private readonly options: { registry: MiddlewareRegistry; context(signal: AbortSignal): ToolContext | undefined; theme(): TuiTheme;
    changed(): void; lifetime: AbortSignal; timeoutMs?: number }) {
    subscribeModUiInvalidation(options.registry, () => { this.generation++; this.options.changed(); }, options.lifetime);
  }
  owners(component: string, requestId: string, props: Data): readonly string[] {
    return this.options.lifetime.aborted ? [] : this.options.registry.owners("ui.render", { surface: "terminal", component, requestId, props });
  }
  site(component: string, requestId: string, props: Data, columns: number, onlyPlugin?: string): ModSiteResult | undefined {
    const slot = component + "\u0000" + requestId + "\u0000" + (onlyPlugin ?? "");
    if (this.options.lifetime.aborted || !this.options.registry.matches("ui.render", { surface: "terminal", component, requestId, props })) {
      this.entries.delete(slot); return undefined;
    }
    const key = this.generation + "\u0000" + columns + "\u0000" + JSON.stringify(props), entry = this.entries.get(slot);
    if (entry && (entry.key === key || entry.pending)) return entry.result;
    this.draw(slot, key, { component, requestId, props }, columns, entry?.result, onlyPlugin);
    return entry?.result;
  }
  text(component: string, requestId: string, props: Data, columns: number, fallback: string, field?: string): string {
    const result = this.site(component, requestId, props, columns);
    if (result?.lines) return result.lines.join("\n");
    const rewritten = field ? result?.props?.[field] : undefined;
    return typeof rewritten === "string" ? rewritten : fallback;
  }
  private draw(slot: string, key: string, site: { component: string; requestId: string; props: Data }, columns: number, previous?: ModSiteResult, onlyPlugin?: string): void {
    this.entries.set(slot, { key: this.entries.get(slot)?.key ?? "", result: previous, pending: true });
    const signal = AbortSignal.any([this.options.lifetime, AbortSignal.timeout(this.options.timeoutMs ?? 10000)]);
    const view = new ModChatRender({ registry: this.options.registry, signal, context: () => this.options.context(signal), theme: this.options.theme,
      columns: () => columns, alive: () => !this.options.lifetime.aborted, write: () => {} });
    const settle = (result: ModSiteResult | undefined) => {
      if (this.options.lifetime.aborted) return;
      const before = this.entries.get(slot)?.result;
      this.entries.set(slot, { key, result, pending: false });
      if (JSON.stringify(before) !== JSON.stringify(result)) this.options.changed();
    };
    void view.renderSite(site, onlyPlugin).then(drawing => settle(drawing.display !== undefined ? { lines: drawing.display.split("\n") } : drawing.props ? { props: drawing.props } : undefined),
      () => settle(undefined));
  }
}
