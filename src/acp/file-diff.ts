import { readFileSync, statSync } from "node:fs";
import { findEditMatch } from "../tools/edit-match.js";

export const FILE_DIFF_MAX_BYTES = 256 * 1024;
export const FILE_DIFF_MAX_EDITS = 1000;
const CONTEXT = 3;

type Op = { readonly kind: " " | "-" | "+"; readonly text: string };

export type AcpFileDiff = Readonly<{
  type: "diff";
  path: string;
  oldText?: string;
  newText: string;
  operation: "add" | "modify";
  patch?: { readonly format: "git_patch"; readonly text: string };
}> & Readonly<Record<string, unknown>>;

export function snapshotFile(path: string): string | null | undefined {
  let size: number;
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return undefined;
    size = stat.size;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? null : undefined;
  }
  if (size > FILE_DIFF_MAX_BYTES) return undefined;
  try {
    const bytes = readFileSync(path);
    if (bytes.length > FILE_DIFF_MAX_BYTES || bytes.includes(0)) return undefined;
    const text = bytes.toString("utf8");
    return Buffer.from(text, "utf8").equals(bytes) ? text : undefined;
  } catch {
    return undefined;
  }
}

export function simulateEdit(name: string, input: Readonly<Record<string, unknown>>, before: string | null): string | undefined {
  if (name === "write_file") {
    if (typeof input["content"] !== "string") return undefined;
    return input["append"] === true ? (before ?? "") + input["content"] : input["content"];
  }
  if (name !== "edit_file" || before === null) return undefined;
  const edits = Array.isArray(input["edits"]) && input["edits"].length
    ? input["edits"] as readonly unknown[]
    : [{ old_string: input["old_string"], new_string: input["new_string"] }];
  let current = before;
  for (const raw of edits) {
    const edit = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
    const oldText = edit["old_string"];
    const newText = edit["new_string"];
    if (typeof oldText !== "string" || !oldText || typeof newText !== "string") return undefined;
    const match = findEditMatch(current, oldText, newText, edit["replace_all"] === true || input["replace_all"] === true);
    if (typeof match === "string") return undefined;
    current = match.result;
  }
  return current;
}

export function fileDiff(path: string, before: string | null, after: string): AcpFileDiff | null {
  if (before === after) return null;
  const text = unifiedPatch(before ?? "", after);
  if (text === "") return null;
  return {
    type: "diff",
    path,
    ...(before !== null ? { oldText: before } : {}),
    newText: after,
    operation: before === null ? "add" : "modify",
    ...(text ? { patch: { format: "git_patch" as const, text } } : {}),
  };
}

export function unifiedPatch(before: string, after: string): string | null {
  const ops = diffOps(splitKeep(before), splitKeep(after));
  if (!ops) return null;
  return hunks(ops);
}

function splitKeep(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function diffOps(a: readonly string[], b: readonly string[]): Op[] | null {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const middle = myers(a.slice(start, endA), b.slice(start, endB));
  if (!middle) return null;
  const same = (text: string): Op => ({ kind: " ", text });
  return [...a.slice(0, start).map(same), ...middle, ...a.slice(endA).map(same)];
}

function myers(a: readonly string[], b: readonly string[]): Op[] | null {
  const n = a.length;
  const m = b.length;
  if (!n) return b.map((text): Op => ({ kind: "+", text }));
  if (!m) return a.map((text): Op => ({ kind: "-", text }));
  const max = Math.min(n + m, FILE_DIFF_MAX_EDITS);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d += 1) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[k - 1 + offset]! < v[k + 1 + offset]!) ? v[k + 1 + offset]! : v[k - 1 + offset]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v[k + offset] = x;
      if (x >= n && y >= m) return backtrack(trace, a, b, offset);
    }
  }
  return null;
}

function backtrack(trace: readonly Int32Array[], a: readonly string[], b: readonly string[], offset: number): Op[] {
  const ops: Op[] = [];
  let x = a.length;
  let y = b.length;
  for (let d = trace.length - 1; d >= 0; d -= 1) {
    const v = trace[d]!;
    const k = x - y;
    const prevK = k === -d || (k !== d && v[k - 1 + offset]! < v[k + 1 + offset]!) ? k + 1 : k - 1;
    const prevX = v[prevK + offset]!;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push({ kind: " ", text: a[x - 1]! });
      x -= 1;
      y -= 1;
    }
    if (d > 0) {
      if (x === prevX) ops.push({ kind: "+", text: b[y - 1]! });
      else ops.push({ kind: "-", text: a[x - 1]! });
    }
    x = prevX;
    y = prevY;
  }
  return ops.reverse();
}

function hunks(ops: readonly Op[]): string {
  const oldAt: number[] = [];
  const newAt: number[] = [];
  let oldLine = 1;
  let newLine = 1;
  for (const op of ops) {
    oldAt.push(oldLine);
    newAt.push(newLine);
    if (op.kind !== "+") oldLine += 1;
    if (op.kind !== "-") newLine += 1;
  }
  const changes = ops.flatMap((op, index) => op.kind === " " ? [] : [index]);
  if (!changes.length) return "";
  const groups: [number, number][] = [];
  for (const index of changes) {
    const last = groups[groups.length - 1];
    if (last && index - last[1] <= 2 * CONTEXT + 1) last[1] = index;
    else groups.push([index, index]);
  }
  const out: string[] = [];
  for (const [first, last] of groups) {
    const from = Math.max(0, first - CONTEXT);
    const to = Math.min(ops.length - 1, last + CONTEXT);
    const slice = ops.slice(from, to + 1);
    const oldCount = slice.filter((op) => op.kind !== "+").length;
    const newCount = slice.filter((op) => op.kind !== "-").length;
    const oldStart = oldCount ? oldAt[from]! : oldAt[from]! - 1;
    const newStart = newCount ? newAt[from]! : newAt[from]! - 1;
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const op of slice) {
      const ended = op.text.endsWith("\n");
      out.push(op.kind + (ended ? op.text.slice(0, -1) : op.text));
      if (!ended) out.push("\\ No newline at end of file");
    }
  }
  return out.join("\n") + "\n";
}
