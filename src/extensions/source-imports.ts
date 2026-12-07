import {existsSync, readFileSync, readdirSync, writeFileSync} from "node:fs";
import {dirname, isAbsolute, join, relative, resolve, sep} from "node:path";
import {pathToFileURL} from "node:url";
import {modSourceTokens, type SourceToken} from "../plugins/mod-source-tokens.js";

const TOKEN_CACHE_LIMIT = 256;
const tokenCache = new Map<string, readonly SourceToken[]>();

export function mayHaveRelativeSpecifier(source: string): boolean {
  return /["']\./.test(source);
}

export function cachedSourceTokens(source: string): readonly SourceToken[] {
  const cached = tokenCache.get(source);
  if (cached) return cached;
  const tokens = modSourceTokens(source);
  if (tokenCache.size >= TOKEN_CACHE_LIMIT) tokenCache.delete(tokenCache.keys().next().value!);
  tokenCache.set(source, tokens);
  return tokens;
}

export function preserveExtensionImports(sourceRoot: string, snapshotRoot: string): void {
  const scan = (directory: string): void => {
    for (const entry of readdirSync(directory, {withFileTypes: true})) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) { scan(path); continue; }
      if (!/\.[cm]?[jt]s$/.test(entry.name)) continue;
      const source = readFileSync(path, "utf8");
      if (!mayHaveRelativeSpecifier(source)) continue;
      const tokens = cachedSourceTokens(source);
      const edits: {start: number; end: number; value: string}[] = [];
      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i]!;
        if (!token.literal || token.escaped || token.start === undefined || token.end === undefined || !token.text.startsWith(".")) continue;
        const previous = tokens[i - 1], call = tokens[i - 2];
        const specifier = previous && !previous.literal && ["from", "import"].includes(previous.text)
          || previous?.text === "(" && call && !call.literal && ["import", "require"].includes(call.text) && tokens[i - 3]?.text !== ".";
        if (!specifier) continue;
        const target = resolve(dirname(path), token.text), rel = relative(snapshotRoot, target);
        if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep)) continue;
        let original = resolve(sourceRoot, relative(snapshotRoot, target));
        if (!existsSync(original) && /\.[cm]?js$/.test(original)) {
          const typed = original.replace(/\.([cm]?)js$/, ".$1ts");
          if (existsSync(typed)) original = typed;
        }
        edits.push({start: token.start, end: token.end, value: JSON.stringify(call?.text === "require" ? original : pathToFileURL(original).href)});
      }
      let rewritten = source;
      for (const edit of edits.reverse()) rewritten = rewritten.slice(0, edit.start) + edit.value + rewritten.slice(edit.end);
      if (rewritten !== source) writeFileSync(path, rewritten, "utf8");
    }
  };
  scan(snapshotRoot);
}
