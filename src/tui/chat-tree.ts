import { visiblePromptText } from "../core/prompt-origin.js";
import type { SessionNode } from "../core/session.js";
import { oneLine } from "./terminal-text.js";

export const TREE_FILTERS = ["requests", "answers", "all", "labels"] as const;
export type TreeFilter = typeof TREE_FILTERS[number];
export type PointKind = "request" | "summary" | "answer" | "tool" | "notice";

export interface ChatPoint { readonly id: string; readonly parentId: string | null; readonly ts: number; readonly kind: PointKind; readonly preview: string }
export interface TreeRow { readonly point: ChatPoint; readonly depth: number; readonly children: number; readonly folded: boolean; readonly hidden: number; readonly here: boolean }

const PREVIEW = 200;

export function chatPoint(node: SessionNode): ChatPoint {
  const { message } = node, text = oneLine(visiblePromptText(message).slice(0, PREVIEW * 4)).trim();
  const tools = message.content.flatMap(part => part.type === "tool_call" ? [part.name] : part.type === "tool_result" ? [oneLine(part.output.slice(0, PREVIEW))] : []);
  const kind: PointKind = message.notice || message.role === "system" ? "notice" : message.role === "user" ? message.isMeta || message.origin?.kind === "plugin" ? "summary" : "request" : message.role === "assistant" && text ? "answer" : "tool";
  return { id: node.id, parentId: node.parentId, ts: node.ts, kind, preview: (text || tools.join(", ")).slice(0, PREVIEW) };
}

function shown(point: ChatPoint, filter: TreeFilter, label: string): boolean {
  if (filter === "all" || label) return true;
  if (filter === "labels") return false;
  return point.kind === "request" || point.kind === "summary" || filter === "answers" && point.kind === "answer";
}

export function treeRows(points: readonly ChatPoint[], options: { readonly head: string | null; readonly filter: TreeFilter; readonly folded: ReadonlySet<string>; readonly label: (id: string) => string }): readonly TreeRow[] {
  const known = new Map(points.map(point => [point.id, point])), nearest = new Map<string, string | null>(), children = new Map<string | null, ChatPoint[]>();
  const owner = (id: string | null): string | null => {
    const passed: string[] = [];
    let at = id;
    while (at !== null && !nearest.has(at)) {
      const point = known.get(at);
      if (!point) { at = null; break; }
      if (shown(point, options.filter, options.label(at))) break;
      passed.push(at); at = point.parentId;
    }
    const found = at === null ? null : nearest.has(at) ? nearest.get(at)! : at;
    for (const each of passed) nearest.set(each, found);
    return found;
  };
  for (const point of points) if (shown(point, options.filter, options.label(point.id))) { const parent = owner(point.parentId); children.set(parent, [...children.get(parent) ?? [], point]); }
  const here = owner(options.head), rows: TreeRow[] = [], sizes = new Map<string, number>();
  const visit = (keep: (point: ChatPoint, depth: number) => boolean): void => {
    const roots = children.get(null) ?? [], stack = [...roots].reverse().map(point => ({ point, depth: roots.length > 1 ? 1 : 0 }));
    while (stack.length) {
      const { point, depth } = stack.pop()!, next = children.get(point.id) ?? [];
      if (keep(point, depth)) stack.push(...[...next].reverse().map(child => ({ point: child, depth: next.length > 1 ? depth + 1 : depth })));
    }
  };
  const order: ChatPoint[] = [];
  visit(point => { order.push(point); return true; });
  for (const point of order.reverse()) sizes.set(point.id, (children.get(point.id) ?? []).reduce((sum, child) => sum + 1 + sizes.get(child.id)!, 0));
  visit((point, depth) => {
    const folded = options.folded.has(point.id) && sizes.get(point.id)! > 0;
    rows.push({ point, depth, children: (children.get(point.id) ?? []).length, folded, hidden: folded ? sizes.get(point.id)! : 0, here: point.id === here });
    return !folded;
  });
  return rows;
}
