import { randomUUID } from "node:crypto";
import type { MiddlewareRegistry } from "../extensions/middleware.js";
import { Fragment, type ModUiChild, type ModUiElement } from "./mod-ui-tree.js";

type Data = Record<string, unknown>;
export interface FoundElement { readonly type: string; readonly key: string | undefined; readonly props: Data; readonly text: string; readonly children: unknown[] }
export interface ElementQuery { readonly type?: string; readonly key?: string; readonly text?: string | RegExp; readonly in?: string }
const SURFACES = ["terminal", "desktop", "vscode", "mobile"];
const TALOS_SURFACES = ["terminal", "vscode"];
const CLIENT_ACTS = ["key", "pointer", "post", "advance", "setBeneath", "resize", "setWindowFocused", "setMotionReduced"];

const isElement = (value: unknown): value is ModUiElement => Boolean(value && typeof value === "object" && !Array.isArray(value) && "type" in value && "props" in value);

function childrenOf(node: ModUiChild): ModUiChild[] {
  if (Array.isArray(node)) return node as ModUiChild[];
  if (!isElement(node)) return [];
  const children = node.props.children as ModUiChild | undefined;
  return children === undefined ? [] : Array.isArray(children) ? children as ModUiChild[] : [children];
}

export function mountedText(node: ModUiChild): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node || typeof node === "boolean") return "";
  if (isElement(node) && typeof node.props.label === "string" && !childrenOf(node).length) return node.props.label;
  return childrenOf(node).map(mountedText).join("");
}

export function findElements(root: ModUiChild, query: ElementQuery): FoundElement[] {
  const found: FoundElement[] = [];
  const walk = (node: ModUiChild, inside: readonly string[]) => {
    if (Array.isArray(node)) { for (const child of node) walk(child as ModUiChild, inside); return; }
    if (!isElement(node)) return;
    const key = typeof node.props.key === "string" ? node.props.key : undefined;
    if (node.type !== Fragment && typeof node.type === "string") {
      const text = mountedText(node);
      const matches = (query.type === undefined || query.type === node.type) && (query.key === undefined || query.key === key)
        && (query.in === undefined || inside.includes(query.in))
        && (query.text === undefined || (typeof query.text === "string" ? text === query.text : query.text.test(text)));
      if (matches) found.push({ type: node.type, key, props: { ...node.props }, text, children: childrenOf(node) });
    }
    for (const child of childrenOf(node)) walk(child, key ? [...inside, key] : inside);
  };
  walk(root, []);
  return found;
}

export async function mountPluginUi(registry: MiddlewareRegistry, signal: AbortSignal, target: Data) {
  const surface = String(target.surface ?? "");
  if (!SURFACES.includes(surface)) throw new Error("$.ui.mount: surface obbligatoria fra " + SURFACES.join(", "));
  if (!TALOS_SURFACES.includes(surface)) throw new Error("$.ui.mount: la superficie " + surface + " non esiste in Talos (solo terminal e vscode)");
  if (typeof target.plugin !== "string" || typeof target.component !== "string") throw new Error("$.ui.mount: plugin e component sono obbligatori");
  const requestId = typeof target.requestId === "string" ? target.requestId : randomUUID();
  let props = (target.props ?? {}) as Data, tree: ModUiChild = null, mounted = true;
  const draw = async () => {
    if (!mounted) throw new Error("Disegno gia' smontato");
    tree = await registry.dispatch("ui.render", { surface, component: target.component, requestId, props, ...(target.viewport ? { viewport: target.viewport } : {}) },
      async () => null, { signal }) as ModUiChild;
  };
  const control = (key: string, types: readonly string[]) => {
    const hit = findElements(tree, { key }).find(element => types.includes(element.type));
    if (!hit) throw new Error("Nessun " + types.join("/") + " con key " + key);
    if (hit.props.isDisabled === true || hit.props.disabled === true) throw new Error("Controllo disabilitato: " + key);
    return hit;
  };
  const act = async (callback: unknown, value: unknown) => {
    const result = typeof callback === "function" ? await (callback as (value: unknown) => unknown)(value) : undefined;
    await draw();
    return result;
  };
  await draw();
  const unsupported = Object.fromEntries(CLIENT_ACTS.map(name => [name, async () => { throw new Error("Non supportato da Talos: " + name + " (elemento Client)"); }]));
  return {
    ...unsupported,
    surface,
    drawn: async () => tree,
    find: async (query: ElementQuery) => findElements(tree, query)[0],
    findAll: async (query: ElementQuery) => findElements(tree, query),
    press: async (press: { key: string; link?: unknown }) => {
      if (press.link !== undefined) throw new Error("Non supportato da Talos: press su un link di Markdown");
      const hit = control(press.key, ["Button", "Link", "Input", "Select"]);
      return act(hit.type === "Button" || hit.type === "Link" ? hit.props.onPress : hit.props.onSubmit, { surface });
    },
    input: async (input: { key: string; text: string }) => {
      const hit = control(input.key, ["Input"]);
      return act(hit.props.onInput ?? hit.props.onChange, input.text);
    },
    select: async (select: { key: string; value: string }) => {
      const hit = control(select.key, ["Select"]);
      return act(hit.props.onSelect ?? hit.props.onChange, select.value);
    },
    redraw: async (next?: Data) => { if (next !== undefined) props = next; await draw(); },
    keepsBeneath: async () => false,
    unmount: async () => { mounted = false; },
  };
}
