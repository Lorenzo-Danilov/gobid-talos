import { existsSync, realpathSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";
import type { Harness } from "../core/bootstrap.js";
import { insideStrict } from "../core/path-inside.js";
import type { ContentPart } from "../core/types.js";
import { cliText as tr } from "./cli-text.js";
import { attachPrintedFiles } from "./print-attachments.js";

const MAX_FILES = 10;
const MAX_CHARS = 400_000;

function mention(path: string): string {
  return `@"${path}"`;
}

export function launchFiles(files: readonly string[], from: string, harness: Pick<Harness, "config" | "fsRoots">): { readonly files: readonly string[]; readonly problem?: string } {
  if (files.length > MAX_FILES) return { files: [], problem: tr("--file accetta al massimo {count} file", "--file accepts at most {count} files", { count: MAX_FILES }) };
  const folder = harness.config.cwd, allowed = [folder, ...harness.fsRoots].filter(existsSync).map(root => realpathSync(root)), chosen: string[] = [];
  for (const path of new Set(files.map(file => resolve(from, file)))) {
    if (/["\n]/.test(path) || !existsSync(path) || !statSync(path).isFile()) return { files: [], problem: tr("file non trovato: {path}", "file not found: {path}", { path }) };
    if (!allowed.some(root => insideStrict(root, realpathSync(path)))) {
      return { files: [], problem: tr("{path} è fuori dal progetto: aggiungi la sua cartella con --add-dir", "{path} is outside the project: add its folder with --add-dir", { path }) };
    }
    chosen.push(relative(folder, path));
  }
  return { files: chosen };
}

export function launchDraft(files: readonly string[]): string {
  return files.map(file => mention(file) + " ").join("");
}

type FileHarness = Parameters<typeof attachPrintedFiles>[1] & Pick<Harness, "config">;

export async function withLaunchFiles(input: string | readonly ContentPart[], files: readonly string[], harness: FileHarness, signal: AbortSignal):
Promise<{ readonly input: string | readonly ContentPart[]; readonly skipped: readonly string[] }> {
  const texts: string[] = [], images: ContentPart[] = [], skipped: string[] = [];
  for (const file of files) {
    const request = await attachPrintedFiles(mention(file), harness, signal);
    if (typeof request.input !== "string") images.push(...request.input.filter(part => part.type !== "text"));
    else if (request.input === mention(file) || texts.join("").length + request.input.length > MAX_CHARS) skipped.push(file);
    else texts.push(request.input.slice(mention(file).length).trim());
  }
  const added = texts.length ? "\n\n" + texts.join("\n\n") : "";
  if (typeof input === "string" && !images.length) return { input: input + added, skipped };
  const parts: readonly ContentPart[] = typeof input === "string" ? [{ type: "text", text: input + added }] : [...input, ...(added ? [{ type: "text" as const, text: added.trim() }] : [])];
  return { input: [...parts, ...images], skipped };
}
