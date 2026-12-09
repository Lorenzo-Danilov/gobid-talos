import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface IgnoreRule {
  readonly base: string;
  readonly pattern: RegExp;
  readonly directoryOnly: boolean;
  readonly negated: boolean;
}

function globToSource(glob: string): string {
  let source = "";
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]!;
    if (char === "*") {
      if (glob[i + 1] === "*") {
        const slashAfter = glob[i + 2] === "/";
        source += slashAfter ? "(?:.*/)?" : ".*";
        i += slashAfter ? 2 : 1;
      } else source += "[^/]*";
    } else if (char === "?") source += "[^/]";
    else if (char === "[") {
      const close = glob.indexOf("]", i + 1);
      if (close < 0) source += "\\[";
      else { source += `[${glob.slice(i + 1, close).replace(/^!/, "^").replace(/\\/g, "\\\\")}]`; i = close; }
    } else source += /[.+^${}()|\\]/.test(char) ? `\\${char}` : char;
  }
  return source;
}

export function parseGitignore(text: string, base: string): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.replace(/(?<!\\)\s+$/, "");
    if (!line || line.startsWith("#")) continue;
    const negated = line.startsWith("!");
    if (negated) line = line.slice(1);
    const directoryOnly = line.endsWith("/");
    if (directoryOnly) line = line.slice(0, -1);
    if (!line) continue;
    const anchored = line.startsWith("/") || line.slice(0, -1).includes("/");
    const body = globToSource(line.replace(/^\//, ""));
    rules.push({ base, pattern: new RegExp(anchored ? `^${body}$` : `(?:^|/)${body}$`), directoryOnly, negated });
  }
  return rules;
}

export function loadGitignore(root: string, relDir: string): IgnoreRule[] {
  try {
    return parseGitignore(readFileSync(join(root, relDir, ".gitignore"), "utf8"), relDir);
  } catch {
    return [];
  }
}

export function isIgnored(rules: readonly IgnoreRule[], rel: string, directory: boolean): boolean {
  let ignored = false;
  for (const rule of rules) {
    if (rule.directoryOnly && !directory) continue;
    if (rule.base && !rel.startsWith(`${rule.base}/`)) continue;
    const local = rule.base ? rel.slice(rule.base.length + 1) : rel;
    if (rule.pattern.test(local)) ignored = !rule.negated;
  }
  return ignored;
}
