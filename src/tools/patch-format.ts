import { toLF } from "./edit-match.js";

export interface PatchLine { readonly mark: " " | "+" | "-"; readonly text: string }
export interface PatchChunk { readonly contexts: readonly string[]; readonly lines: readonly PatchLine[]; readonly atEnd: boolean }
export type PatchOperation =
  | { readonly kind: "add"; readonly path: string; readonly content: string }
  | { readonly kind: "delete"; readonly path: string }
  | { readonly kind: "update"; readonly path: string; readonly moveTo?: string; readonly chunks: readonly PatchChunk[] };

export class PatchError extends Error {}

const BEGIN = "*** Begin Patch", END = "*** End Patch", END_OF_FILE = "*** End of File";
const SECTION = /^\*\*\* (Add|Delete|Update) File:\s*(.*)$/;
const MOVE = /^\*\*\* Move to:\s*(.*)$/;
const LINE_NUMBERS = /^-\d+(?:,\d+)? \+\d+(?:,\d+)? @@/;

interface Cursor { readonly lines: readonly string[]; at: number }

export function parsePatch(raw: string): readonly PatchOperation[] {
  const lines = unwrapped(raw).split("\n");
  if (lines[0]?.trim() !== BEGIN) throw new PatchError(`la prima riga deve essere ${BEGIN}`);
  if (lines.length < 2 || lines.at(-1)!.trim() !== END) throw new PatchError(`manca ${END} in fondo: la patch potrebbe essere incompleta`);
  const cursor: Cursor = { lines: lines.slice(0, -1), at: 1 }, operations: PatchOperation[] = [];
  while (cursor.at < cursor.lines.length) {
    const line = cursor.lines[cursor.at]!.trim();
    if (!line) { cursor.at += 1; continue; }
    operations.push(section(cursor, line));
  }
  if (!operations.length) throw new PatchError("la patch non contiene file");
  return operations;
}

export function patchPaths(raw: string): readonly string[] {
  const paths = toLF(raw).split("\n").flatMap(line => (SECTION.exec(line.trim())?.[2] ?? MOVE.exec(line.trim())?.[1] ?? "").trim() || []);
  return [...new Set(paths)];
}

function unwrapped(raw: string): string {
  const text = toLF(raw).trim();
  const heredoc = /^(?:apply_patch\s+)?<<-?\s*(['"]?)(\w+)\1\n([\s\S]*)\n\2$/.exec(text)?.[3];
  return (heredoc ?? /^```\w*\n([\s\S]*)\n```$/.exec(text)?.[1] ?? text).trim();
}

function section(cursor: Cursor, line: string): PatchOperation {
  const header = SECTION.exec(line), path = header?.[2]?.trim();
  if (!header) throw new PatchError(`riga ${cursor.at + 1}: attesa una riga *** Add File, *** Update File o *** Delete File`);
  if (!path) throw new PatchError(`riga ${cursor.at + 1}: manca il percorso del file`);
  cursor.at += 1;
  if (header[1] === "Delete") return { kind: "delete", path };
  return header[1] === "Add" ? added(cursor, path) : updated(cursor, path);
}

function body(cursor: Cursor): readonly { readonly line: string; readonly number: number }[] {
  const start = cursor.at;
  while (cursor.at < cursor.lines.length && !SECTION.test(cursor.lines[cursor.at]!.trimEnd())) cursor.at += 1;
  const lines = cursor.lines.slice(start, cursor.at).map((line, index) => ({ line, number: start + index + 1 }));
  return lines.slice(0, lines.findLastIndex(({ line }) => line !== "") + 1);
}

function added(cursor: Cursor, path: string): PatchOperation {
  const lines = body(cursor).map(({ line, number }) => {
    if (line && !line.startsWith("+")) throw new PatchError(`riga ${number}: in *** Add File ogni riga inizia con +`);
    return line.slice(1) + "\n";
  });
  return { kind: "add", path, content: lines.join("") };
}

function updated(cursor: Cursor, path: string): PatchOperation {
  const moveTo = MOVE.exec(cursor.lines[cursor.at]?.trim() ?? "")?.[1]?.trim();
  if (moveTo !== undefined) cursor.at += 1;
  if (moveTo === "") throw new PatchError(`riga ${cursor.at}: manca il percorso di *** Move to`);
  const chunks: { contexts: string[]; lines: PatchLine[]; atEnd: boolean }[] = [];
  const open = (fresh: boolean) => {
    const last = chunks.at(-1);
    if (last && !(fresh && last.lines.length) && !last.atEnd) return last;
    const chunk = { contexts: [], lines: [], atEnd: false };
    chunks.push(chunk);
    return chunk;
  };
  for (const { line, number } of body(cursor)) {
    if (line.trimEnd() === END_OF_FILE) { open(false).atEnd = true; continue; }
    if (line.startsWith("@@")) {
      const context = line.slice(2).replace(/^ /, ""), chunk = open(true);
      if (context.trim() && !LINE_NUMBERS.test(context)) chunk.contexts.push(context);
      continue;
    }
    const mark = line === "" ? " " : line[0];
    if (mark !== " " && mark !== "+" && mark !== "-") throw new PatchError(`riga ${number}: ogni riga di *** Update File inizia con uno spazio, + o -`);
    open(false).lines.push({ mark, text: line.slice(1) });
  }
  const filled = chunks.filter(chunk => chunk.lines.length);
  if (!filled.length && !moveTo) throw new PatchError(`${path}: nessuna modifica nella sezione *** Update File`);
  return { kind: "update", path, ...(moveTo ? { moveTo } : {}), chunks: filled };
}
