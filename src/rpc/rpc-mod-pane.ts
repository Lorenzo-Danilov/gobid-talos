import { errorText } from "../core/values.js";
import { AsyncResource } from "node:async_hooks";
import type { ExtensionPane } from "../extensions/types.js";
import { Fragment, type ModUiChild } from "../plugins/mod-ui-tree.js";

export type PaneNode = string | { readonly t: string; readonly p: Readonly<Record<string, unknown>>; readonly c: readonly PaneNode[] };
export type RpcPaneEvent =
  | { readonly type: "ui_pane_open"; readonly id: string; readonly title: string }
  | { readonly type: "ui_pane"; readonly id: string; readonly tree: readonly PaneNode[]; readonly error?: string }
  | { readonly type: "ui_pane_close"; readonly id: string };

const SVG_MAX = 256 * 1024;
const NODES_MAX = 4000;
const ACTIONS = ["onPress", "onChange", "onInput", "onSelect", "onSubmit"];
export type PaneControls = Map<string, { readonly type: string; readonly props: Readonly<Record<string, unknown>> }>;

export function svgDataUri(source: string): string | null {
  if (typeof source !== "string" || source.length > SVG_MAX || !/^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(source)) return null;
  if (/<script|<foreignObject|\son\w+\s*=|javascript:|<iframe|<embed|<object/i.test(source)) return null;
  return "data:image/svg+xml;base64," + Buffer.from(source, "utf8").toString("base64");
}

export function serializePaneTree(root: ModUiChild, controls?: PaneControls): PaneNode[] {
  let count = 0;
  const walk = (child: ModUiChild): PaneNode[] => {
    if (++count > NODES_MAX) throw new Error("Albero del pannello troppo grande");
    if (child === null || child === undefined || typeof child === "boolean") return [];
    if (typeof child === "string" || typeof child === "number") return [String(child)];
    if (Array.isArray(child)) return child.flatMap(walk);
    const element = child as Exclude<ModUiChild, readonly ModUiChild[] | string | number | boolean | null | undefined>;
    const type = element.type === Fragment ? "Fragment" : typeof element.type === "string" ? element.type : "Unsupported";
    const props: Record<string, unknown> = {};
    if (controls && typeof element.props.key === "string" && ["Button", "Input", "Select", "Link"].includes(type)) controls.set(element.props.key, { type, props: element.props });
    for (const [key, value] of Object.entries(element.props)) {
      if (key === "children") continue;
      if (typeof value === "function") { if (ACTIONS.includes(key)) props[key] = true; continue; }
      if (value === undefined || typeof value === "symbol" || typeof value === "bigint") continue;
      props[key] = JSON.parse(JSON.stringify(value));
    }
    if (type === "Svg") {
      const uri = svgDataUri(String(element.props.source ?? ""));
      return [{ t: "Svg", p: { src: uri, alt: String(element.props.alt ?? ""), ...(typeof element.props.width === "number" ? { width: element.props.width } : {}),
        ...(typeof element.props.height === "number" ? { height: element.props.height } : {}) }, c: [] }];
    }
    return [{ t: type, p: props, c: walk(element.props.children as ModUiChild) }];
  };
  return walk(root);
}

export class RpcModPanes {
  private readonly panes = new Map<string, { pane: ExtensionPane; release: () => void; drawing: boolean; dirty: boolean; controls: PaneControls }>();
  private readonly scope = new AsyncResource("talos-rpc-mod-pane");
  constructor(private readonly send: (event: RpcPaneEvent) => void, private readonly size = { columns: 100, rows: 40 }) {}

  private redraw(id: string): void { this.scope.runInAsyncScope(() => { void this.draw(id); }); }

  open(pane: ExtensionPane): void {
    this.panes.get(pane.id)?.release();
    const entry = { pane, release: () => {}, drawing: false, dirty: true, controls: new Map() as PaneControls };
    entry.release = pane.subscribe(() => { entry.dirty = true; this.redraw(pane.id); });
    this.panes.set(pane.id, entry);
    pane.signal.addEventListener("abort", () => this.closed(pane.id), { once: true });
    this.send({ type: "ui_pane_open", id: pane.id, title: pane.title });
    this.redraw(pane.id);
  }

  async event(id: string, kind: "press" | "input" | "select" | "close", key: string, value?: unknown): Promise<void> {
    const entry = this.panes.get(id);
    if (!entry) throw new Error("Pannello mod sconosciuto");
    if (kind === "close") { if (entry.pane.requestClose) await entry.pane.requestClose(); else entry.pane.close(); this.closed(id); return; }
    const control = entry.controls.get(key);
    if (!control || control.props.disabled === true || control.props.isDisabled === true) throw new Error("Controllo del pannello non disponibile: " + key);
    const props = control.props;
    const callback = kind === "press" && (control.type === "Input" || control.type === "Select") ? props.onSubmit
      : kind === "press" ? props.onPress : kind === "input" ? props.onInput ?? props.onChange : props.onSelect;
    await this.scope.runInAsyncScope(() => entry.pane.invoke(kind, key, kind === "press" && control.type === "Button" ? { surface: "vscode" } : value, callback));
    entry.dirty = true; await this.scope.runInAsyncScope(() => this.draw(id));
  }

  closeAll(): void { for (const id of [...this.panes.keys()]) { this.panes.get(id)?.pane.close(); this.closed(id); } }

  private closed(id: string): void {
    const entry = this.panes.get(id); if (!entry) return;
    this.panes.delete(id); entry.release();
    this.send({ type: "ui_pane_close", id });
  }

  private async draw(id: string): Promise<void> {
    const entry = this.panes.get(id);
    if (!entry || entry.drawing || !entry.dirty) return;
    entry.drawing = true; entry.dirty = false;
    try {
      const tree = await entry.pane.render(this.size.columns, this.size.rows, { isFocused: true });
      const controls: PaneControls = new Map();
      const serialized = serializePaneTree(tree as ModUiChild, controls);
      if (this.panes.get(id) === entry) { entry.controls = controls; this.send({ type: "ui_pane", id, tree: serialized }); }
    } catch (error) {
      if (this.panes.get(id) === entry) this.send({ type: "ui_pane", id, tree: [], error: (errorText(error)).slice(0, 2000) });
    } finally {
      entry.drawing = false;
      if (entry.dirty && this.panes.get(id) === entry) this.redraw(id);
    }
  }
}
