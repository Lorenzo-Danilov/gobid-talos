import type { ExtensionUi } from "../extensions/types.js";
import { RpcModPanes, type RpcPaneEvent } from "./rpc-mod-pane.js";

export type RpcUiRequest =
  | { readonly requestId: string; readonly kind: "confirm"; readonly title: string; readonly message: string; readonly permission?: boolean }
  | { readonly requestId: string; readonly kind: "select"; readonly title: string; readonly items: readonly string[] }
  | { readonly requestId: string; readonly kind: "input"; readonly title: string; readonly placeholder?: string };

export type RpcUiEvent =
  | ({ readonly type: "ui_request" } & RpcUiRequest)
  | { readonly type: "ui_cancel"; readonly requestId: string }
  | { readonly type: "ui_notify"; readonly message: string; readonly level: "info" | "warn" | "error" }
  | { readonly type: "ui_status"; readonly key: string; readonly text: string }
  | { readonly type: "ui_widget"; readonly key: string; readonly lines: readonly string[] }
  | RpcPaneEvent;

type RpcUiRequestBody = RpcUiRequest extends infer Request ? Request extends RpcUiRequest ? Omit<Request, "requestId"> : never : never;

export const UI_TEXT_MAX = 4000;
export const UI_ITEMS_MAX = 200;
export const UI_WIDGET_LINES_MAX = 40;

function limitUiText(text: unknown, max = UI_TEXT_MAX): string {
  const value = typeof text === "string" ? text : String(text ?? "");
  return value.length > max ? `${value.slice(0, max)}...` : value;
}

interface Pending {
  readonly kind: RpcUiRequest["kind"];
  readonly resolve: (value: unknown) => void;
  readonly cleanup: () => void;
}

export class RpcExtensionUi {
  private readonly pending = new Map<string, Pending>();
  private counter = 0;

  readonly panes: RpcModPanes;
  constructor(private readonly send: (event: RpcUiEvent) => void) { this.panes = new RpcModPanes(event => this.send(event)); }

  get pendingCount(): number {
    return this.pending.size;
  }

  private ask<T>(request: RpcUiRequestBody, fallback: T, map: (value: unknown) => T, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.resolve(fallback);
    this.counter += 1;
    const requestId = `ui-${Date.now().toString(36)}-${this.counter}`;
    return new Promise<T>((resolve) => {
      const onAbort = () => this.settle(requestId, undefined, true);
      const cleanup = () => signal?.removeEventListener("abort", onAbort);
      this.pending.set(requestId, {
        kind: request.kind,
        resolve: (value) => resolve(value === undefined ? fallback : map(value)),
        cleanup,
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      this.send({ type: "ui_request", requestId, ...request } as RpcUiEvent);
    });
  }

  private settle(requestId: string, value: unknown, cancelled: boolean): boolean {
    const entry = this.pending.get(requestId);
    if (!entry) return false;
    this.pending.delete(requestId);
    entry.cleanup();
    if (cancelled) this.send({ type: "ui_cancel", requestId });
    entry.resolve(value);
    return true;
  }

  answer(requestId: string, value: unknown): boolean {
    return this.settle(requestId, value === null ? undefined : value, false);
  }

  cancelAll(): void {
    this.panes.closeAll();
    for (const requestId of [...this.pending.keys()]) this.settle(requestId, undefined, true);
  }

  readonly ui: ExtensionUi = {
    confirm: (title, message, signal, origin) => this.ask(
      { kind: "confirm", title: limitUiText(title, 300), message: limitUiText(message), ...(origin?.permission ? { permission: true } : {}) },
      false,
      (value) => value === true,
      signal,
    ),
    select: <T>(title: string, items: readonly { label: string; value: T }[]) => {
      const shown = items.slice(0, UI_ITEMS_MAX);
      return this.ask<T | null>(
        { kind: "select", title: limitUiText(title, 300), items: shown.map((item) => limitUiText(item.label, 300)) },
        null,
        (value) => (typeof value === "number" && Number.isInteger(value) && value >= 0 && value < shown.length ? shown[value]!.value : null),
      );
    },
    input: (title, opts) => this.ask<string | null>(
      { kind: "input", title: limitUiText(title, 300), ...(opts?.placeholder ? { placeholder: limitUiText(opts.placeholder, 300) } : {}) },
      null,
      (value) => (typeof value === "string" ? value : null),
    ),
    notify: (message, type) => this.send({ type: "ui_notify", message: limitUiText(message), level: type ?? "info" }),
    setStatus: (key, text) => this.send({ type: "ui_status", key: limitUiText(key, 120), text: limitUiText(text, 300) }),
    setWidget: (key, lines) => this.send({ type: "ui_widget", key: limitUiText(key, 120), lines: lines.slice(0, UI_WIDGET_LINES_MAX).map((line) => limitUiText(line, 400)) }),
    openPane: (pane) => this.panes.open(pane),
  };
}
