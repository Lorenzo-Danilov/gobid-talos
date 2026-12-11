import type { MiddlewareRegistry } from "../extensions/middleware.js";
import type { ToolContext } from "../core/types.js";
import type { TuiTheme } from "./branding.js";
import { ModChatRender } from "./mod-chat-render.js";

export type ModPlaceResult = { isPlaced: true; requestId: string } | { isPlaced: false; requestId?: string; reason: string };

export class ModPlacedRows {
  private readonly placed = new Map<string, string>();
  constructor(private readonly options: { registry: MiddlewareRegistry; session(): string; context(signal: AbortSignal): ToolContext | undefined;
    theme(): TuiTheme; columns(): number; write(text: string): void; timeoutMs?: number }) {}
  async place(plugin: string, id: string): Promise<ModPlaceResult> {
    if (typeof id !== "string" || !/^[\w.:-]{1,128}$/.test(id)) throw new Error("ui.place richiede un id valido");
    const session = this.options.session(), key = session + "\u0000" + plugin + "\u0000" + id;
    const standing = this.placed.get(key);
    if (standing) return { isPlaced: true, requestId: standing };
    const requestId = plugin + ":" + id;
    if (!this.options.registry.matches("ui.render", { surface: "terminal", component: "Placed", requestId, props: { id, plugin } }))
      return { isPlaced: false, requestId, reason: "no-hook" };
    const signal = AbortSignal.timeout(this.options.timeoutMs ?? 10000);
    const view = new ModChatRender({ registry: this.options.registry, signal, context: () => this.options.context(signal), theme: this.options.theme,
      columns: this.options.columns, alive: () => this.options.session() === session, write: () => {} });
    const drawing = await view.renderSite({ component: "Placed", requestId, props: { id, plugin } });
    if (this.options.session() !== session) return { isPlaced: false, requestId, reason: "session-changed" };
    if (!drawing.display) return { isPlaced: false, requestId, reason: "no-drawing" };
    this.options.write(drawing.display.endsWith("\n") ? drawing.display : drawing.display + "\n");
    this.placed.set(key, requestId);
    return { isPlaced: true, requestId };
  }
}
