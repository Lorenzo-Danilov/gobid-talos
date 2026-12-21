import { talosConfigDir, homeDirFromEnv } from "./env-paths.js";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { createHash } from "node:crypto";
import { parseFrontmatterDocument } from "./frontmatter.js";
import { isInside } from "./path-inside.js";

function glob(pattern: string): RegExp {
  const pieces = pattern.replace(/\\/g, "/").replace(/^\//, "").split(/(\*\*\/|\*\*|\*|\?|\{[^}]+\})/);
  return new RegExp("^" + pieces.map(part => part === "**/" ? "(?:.*/)?" : part === "**" ? ".*" : part === "*" ? "[^/]*" : part === "?" ? "[^/]" : part.startsWith("{") ? "(?:" + part.slice(1, -1).split(",").map(value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("") + "$");
}

export class InstructionRuntime {
  readonly warnings = new Set<string>();
  private readonly sourceFiles = new Map<string,string>();
  sources(): readonly {path:string;text:string}[] { return [...this.sourceFiles].map(([path,text])=>({path,text})); }
  private readonly loaded = new Map<string, { readonly digest: string; readonly block: string }>();
  private readonly roots: readonly string[];
  constructor(readonly cwd: string, additionalRoots: readonly string[] = [], private readonly explicitFiles: readonly string[] = [], private readonly personalRules: readonly string[] = []) {
    this.roots = [cwd, ...additionalRoots, ...personalRules].filter(existsSync).map(path => realpathSync(path));
  }
  private allowed(path: string): boolean { return existsSync(path) && (this.roots.some(root => isInside(root, realpathSync(path))) || this.explicitFiles.some(file => resolve(file) === resolve(path))); }
  expand(path: string, depth = 0, ancestors = new Set<string>(), work = { bytes: 0 }): string {
    if (!this.allowed(path)) { this.warnings.add(`Import esterno o assente: ${path}`); return ""; }
    const file = realpathSync(path);
    if (depth > 4 || ancestors.has(file)) { this.warnings.add(`Import ciclico o troppo profondo: ${file}`); return ""; }
    const stat = statSync(file); if (!stat.isFile() || stat.size > 128000) { this.warnings.add(`Istruzioni troppo grandi: ${file}`); return ""; }
    if (work.bytes + stat.size > 256000) { this.warnings.add("Budget import istruzioni superato"); return ""; } work.bytes += stat.size;
    const text = readFileSync(file, "utf8");this.sourceFiles.set(file,text);
    const next = new Set([...ancestors, file]);
    let fenced = false, total = text.length;
    return text.split(/\r?\n/).map(line => {
      if (/^\s*```|^\s*~~~/.test(line)) { fenced = !fenced; return line; }
      if (fenced) return line;
      return line.replace(/(^|\s)@((?:\\ |[^\s`"'])+)/g, (match, before: string, value: string) => {
        const target = resolve(dirname(file), value.replace(/\\ /g, " "));
        if (!existsSync(target)) return match;
        const imported = this.expand(target, depth + 1, next, work); total += imported.length;
        if (total > 256000) { this.warnings.add("Budget import istruzioni superato"); return match; }
        return before + `\n[IMPORTED_INSTRUCTIONS ${relative(this.cwd, target)}]\n${imported}\n[/IMPORTED_INSTRUCTIONS]\n`;
      });
    }).join("\n");
  }
  private changed(path: string, text: string): string {
    const digest = createHash("sha256").update(text).digest("hex");
    if (this.loaded.get(path)?.digest === digest) return "";
    const block = `[FILE_INSTRUCTIONS ${relative(this.cwd, path)}]\n${text}\n[/FILE_INSTRUCTIONS]`;
    this.loaded.set(path, { digest, block }); return `\n${block}`;
  }
  active(): readonly string[] { return [...this.loaded.values()].map(entry => entry.block.slice(0, 256000)); }
  withRoots(additionalRoots: readonly string[]): InstructionRuntime {
    const next = new InstructionRuntime(this.cwd, additionalRoots, this.explicitFiles, this.personalRules);
    for (const [path, entry] of this.loaded) if (next.allowed(path)) next.loaded.set(path, entry);
    return next;
  }
  forFile(path: string): string {
    const target = resolve(this.cwd, path); let ancestor = target;
    while (!existsSync(ancestor) && dirname(ancestor) !== ancestor) ancestor = dirname(ancestor);
    const existing = resolve(realpathSync(ancestor), relative(ancestor, target));
    if (!this.roots.some(root => isInside(root, existing))) return "";
    const folders: string[] = []; let current = dirname(target);
    while (isInside(this.cwd, current) && current !== this.cwd) { folders.unshift(current); current = dirname(current); }
    let output = "";
    for (const folder of folders) for (const name of ["AGENTS.md", "CLAUDE.md", ".claude/CLAUDE.md", ".talos/SYSTEM.md"]) {
      const file = join(folder, name); if (this.allowed(file)) output += this.changed(file, this.expand(file));
    }
    let remaining = 500;
    for (const [base, directory] of [...this.personalRules.map(directory => [this.cwd, directory] as const), ...[this.cwd, ...folders].flatMap(base => [join(base, ".claude/rules"), join(base, ".talos/rules")].map(directory => [base, directory] as const))]) {
      const walk = (dir: string, depth: number) => {
        if (remaining <= 0 || !this.allowed(dir) || depth > 5) return;
        for (const entry of readdirSync(dir, { withFileTypes: true }).slice(0, 200)) {
          if (--remaining < 0) return;
          const file = join(dir, entry.name); if (entry.isSymbolicLink()) continue;
          if (entry.isDirectory()) { walk(file, depth + 1); continue; }
          if (!entry.name.endsWith(".md") || statSync(file).size > 128000) continue;
          const { fields, body } = parseFrontmatterDocument(this.expand(file));
          const paths = fields["paths"];
          if (paths !== undefined && (!Array.isArray(paths) || !paths.some(value => typeof value === "string" && glob(value.includes("/") ? value : "**/" + value).test(relative(base, target).split(sep).join("/"))))) continue;
          output += this.changed(file, body);
        }
      };
      walk(directory, 0);
    }
    return output.slice(0, 256000);
  }
}

export function personalRuleDirectories(env: NodeJS.ProcessEnv): readonly string[] {
  return env["TALOS_NO_GLOBAL_CONFIG"] === "1" ? [] : [join(homeDirFromEnv(env), ".claude/rules"), join(talosConfigDir(env), "rules")];
}
