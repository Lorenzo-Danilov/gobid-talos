import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface PromptTemplate {
  readonly name: string;
  readonly description: string;
  readonly argumentHint: string;
  readonly body: string;
  readonly path: string;
}

interface Frontmatter {
  readonly description?: string;
  readonly argumentHint?: string;
  readonly body: string;
}

function parseFrontmatter(raw: string): Frontmatter {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!m) return { body: raw };
  const head = m[1] ?? "";
  const body = m[2] ?? "";
  let description: string | undefined;
  let argumentHint: string | undefined;
  for (const line of head.split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim());
    if (!kv) continue;
    const key = (kv[1] ?? "").toLowerCase();
    const value = unquote((kv[2] ?? "").trim());
    if (key === "description") description = value;
    else if (key === "argument-hint" || key === "argumenthint") argumentHint = value;
  }
  return { description, argumentHint, body };
}

function unquote(s: string): string {
  if (s.length >= 2 && ((s[0] === '"' && s.at(-1) === '"') || (s[0] === "'" && s.at(-1) === "'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function firstNonEmptyLine(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (t) return t.length > 80 ? t.slice(0, 77) + "..." : t;
  }
  return "";
}

export function parseTemplateFile(path: string): PromptTemplate | null {
  try {
    const raw = readFileSync(path, "utf8");
    const fm = parseFrontmatter(raw);
    const name = path.replace(/.*[\\/]/, "").replace(/\.md$/i, "");
    const body = fm.body.replace(/^\s+/, "");
    return {
      name,
      description: fm.description ?? firstNonEmptyLine(body),
      argumentHint: fm.argumentHint ?? "",
      body,
      path,
    };
  } catch {
    return null;
  }
}

export function splitArgs(input: string): readonly string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    out.push(m[1] ?? m[2] ?? m[3] ?? "");
  }
  return out;
}

export function expandTemplate(body: string, args: readonly string[]): string {
  const all = args.join(" ");
  let out = body;

  out = out.replace(/\$\{@:(\d+)(?::(\d+))?\}/g, (_full, nRaw: string, lRaw?: string) => {
    const start = Math.max(1, parseInt(nRaw, 10));
    const slice = lRaw !== undefined
      ? args.slice(start - 1, start - 1 + parseInt(lRaw, 10))
      : args.slice(start - 1);
    return slice.join(" ");
  });

  out = out.replace(/\$\{(\d+):-([^}]*)\}/g, (_full, nRaw: string, def: string) => {
    const v = args[parseInt(nRaw, 10) - 1];
    return v !== undefined && v !== "" ? v : def;
  });

  out = out.replace(/\$ARGUMENTS\b/g, all).replace(/\$@/g, all);

  out = out.replace(/\$(\d+)/g, (_full, nRaw: string) => args[parseInt(nRaw, 10) - 1] ?? "");

  return out;
}

function templateDirs(cwd: string, projectTrusted: boolean): readonly string[] {
  const dirs = [
    join(homedir(), ".talos", "agent", "prompts"),
    join(homedir(), ".talos", "prompts"),
  ];
  if (projectTrusted) dirs.push(join(cwd, ".talos", "prompts"));
  return dirs;
}

export function loadTemplates(
  cwd: string,
  extraPaths: readonly string[] = [],
  projectTrusted = true,
): readonly PromptTemplate[] {
  const byName = new Map<string, PromptTemplate>();
  for (const dir of templateDirs(cwd, projectTrusted)) {
    if (!existsSync(dir)) continue;
    let files: string[];
    try {
      files = readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.toLowerCase().endsWith(".md")) continue;
      const tpl = parseTemplateFile(join(dir, file));
      if (tpl) byName.set(tpl.name, tpl);
    }
  }
  for (const path of extraPaths) {
    const tpl = parseTemplateFile(path);
    if (tpl) byName.set(tpl.name, tpl);
  }
  return [...byName.values()];
}

export function findTemplate(templates: readonly PromptTemplate[], name: string): PromptTemplate | undefined {
  return templates.find((t) => t.name === name);
}

export function renderTemplate(tpl: PromptTemplate, rawArgs: string): string {
  return expandTemplate(tpl.body, splitArgs(rawArgs)).trim();
}
