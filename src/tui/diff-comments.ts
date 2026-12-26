import type { RepositoryDiff } from "../core/workspace-diff.js";
import type { ScreenKey } from "./terminal-screen.js";
import { plainText } from "./terminal-text.js";
import { tr } from "./i18n.js";

const MAX_COMMENT = 4_000;
const MAX_COMMENTS = 200;

export interface DiffLine { readonly root: string; readonly path: string; readonly line: number; readonly removed: boolean; readonly code: string }
export interface DiffComment extends DiffLine { readonly text: string }

export function numberedLines(root: string, path: string, lines: readonly string[]): readonly (DiffLine | undefined)[] {
  let before = 1, after = 1;
  return lines.map(code => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(code);
    if (hunk) { before = Number(hunk[1]); after = Number(hunk[2]); return undefined; }
    if (code.startsWith("@@") || code.startsWith("\\")) return undefined;
    const removed = code.startsWith("-"), line = removed ? before : after;
    if (!code.startsWith("+")) before += 1;
    if (!removed) after += 1;
    return { root, path, line, removed, code };
  });
}

export function commentPrompt(comments: readonly DiffComment[], repositories: readonly Pick<RepositoryDiff, "root" | "name">[]): string {
  const clean = (text: string): string => plainText(text).replace(/[\x00-\x1f\x7f]+/g, " ").trimEnd();
  const groups = [...new Set(comments.map(comment => comment.root))].map(root => {
    const rows = comments.filter(comment => comment.root === root).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line || Number(b.removed) - Number(a.removed));
    return [tr("Repository {name} ({root})", "Repository {name} ({root})", { name: repositories.find(item => item.root === root)?.name ?? root, root }), ...rows.map(row =>
      `- ${clean(row.path)}:${row.line}${row.removed ? " " + tr("(riga tolta)", "(removed line)") : ""}\n  > ${clean(row.code).slice(0, 400)}\n  ${row.text.replace(/\n/g, "\n  ")}`)].join("\n");
  });
  return [tr("Ho riletto le modifiche nei file e ho lasciato questi commenti. Leggi il codice intorno a ogni riga e sistema ciò che chiedo; se un commento è una domanda, rispondi.", "I reviewed the file changes and left these comments. Read the code around each line and fix what I ask; if a comment is a question, answer it."), ...groups].join("\n\n");
}

const sameLine = (a: DiffLine, b: DiffLine): boolean => a.root === b.root && a.path === b.path && a.line === b.line && a.removed === b.removed && a.code === b.code;

export class DiffComments {
  private items: readonly DiffComment[] = [];
  private draft: { readonly target: DiffLine; readonly text: string } | undefined;

  get all(): readonly DiffComment[] { return this.items; }
  get writing(): { readonly target: DiffLine; readonly text: string } | undefined { return this.draft; }
  at(target: DiffLine | undefined): DiffComment | undefined { return target && this.items.find(item => sameLine(item, target)); }
  open(target: DiffLine): void { if (this.at(target) || this.items.length < MAX_COMMENTS) this.draft = { target, text: this.at(target)?.text ?? "" }; }
  remove(target: DiffLine): void { this.items = this.items.filter(item => !sameLine(item, target)); }
  clear(): void { this.items = []; }

  type(text: string): void {
    if (this.draft) this.draft = { ...this.draft, text: (this.draft.text + text.replace(/\r\n?/g, "\n").replace(/[\x00-\x09\x0b-\x1f\x7f]/g, "")).slice(0, MAX_COMMENT) };
  }

  key(text: string, key: ScreenKey): void {
    const draft = this.draft;
    if (!draft) return;
    if (key.name === "escape" || key.ctrl && key.name === "c") { this.draft = undefined; return; }
    if (key.name === "return" || key.name === "enter") {
      if (key.shift || key.meta) { this.type("\n"); return; }
      this.remove(draft.target);
      if (draft.text.trim()) this.items = [...this.items, { ...draft.target, text: draft.text.trim() }];
      this.draft = undefined;
      return;
    }
    if (key.name === "backspace") { this.draft = { ...draft, text: [...draft.text].slice(0, -1).join("") }; return; }
    if (key.ctrl && key.name === "u") { this.draft = { ...draft, text: "" }; return; }
    if (!key.ctrl && !key.meta && text) this.type(text);
  }
}
