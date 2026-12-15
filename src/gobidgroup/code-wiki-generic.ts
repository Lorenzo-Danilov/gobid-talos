import type { CodeSymbol } from "./code-graph-types.js";
import { normalizeRelPath } from "./architecture-map.js";
import type { ExportRule, ImportResolve, LanguageSpec } from "./code-wiki-languages.js";
import { blank } from "./code-wiki-mask.js";

export class LanguageSpecError extends Error {}

interface CompiledSymbolRule {
  readonly re: RegExp; readonly kind: string; readonly name: number; readonly kindGroup?: number; readonly container?: number;
  readonly scope: "any" | "top" | "member"; readonly opens?: "container" | "namespace"; readonly symbol: boolean; readonly exported?: ExportRule;
}
interface CompiledImportRule { readonly re: RegExp; readonly group: number; readonly resolve: ImportResolve }

export interface CompiledLanguage {
  readonly spec: LanguageSpec;
  readonly id: string;
  readonly extensions: readonly string[];
  readonly symbols: readonly CompiledSymbolRule[];
  readonly imports: readonly CompiledImportRule[];
  readonly block?: { readonly start: RegExp; readonly end: RegExp; readonly line: RegExp; readonly group: number; readonly resolve: ImportResolve };
  readonly tests?: RegExp;
  readonly stop: ReadonlySet<string>;
  readonly exportRes: ReadonlyMap<string, RegExp>;
}

const RESOLVE: readonly ImportResolve[] = ["path", "module", "dir", "rust-mod"];
const MAX_LINE = 2000;

function regex(value: unknown, where: string): RegExp {
  if (value instanceof RegExp) return value;
  if (typeof value !== "string" || !value) throw new LanguageSpecError(`${where}: serve una regex (stringa)`);
  if (value.length > 500) throw new LanguageSpecError(`${where}: regex troppo lunga (massimo 500 caratteri)`);
  try { return new RegExp(value); } catch (err) { throw new LanguageSpecError(`${where}: regex non valida (${(err as Error).message})`); }
}

function group(value: unknown, fallback: number, where: string): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 9) throw new LanguageSpecError(`${where}: gruppo non valido (${String(value)})`);
  return value;
}

export function normalizeExtension(raw: unknown): string {
  const text = String(raw ?? "").trim().toLowerCase();
  if (!/^\.?[a-z0-9_+-]{1,16}$/.test(text)) throw new LanguageSpecError(`estensione non valida: ${String(raw)} (es. ".rs")`);
  return text.startsWith(".") ? text : `.${text}`;
}

function exportRegex(rule: ExportRule | undefined, where: string, out: Map<string, RegExp>): void {
  if (rule === undefined || ["always", "capital", "no_underscore"].includes(rule)) return;
  if (typeof rule !== "string") throw new LanguageSpecError(`${where}: exported deve essere always, capital, no_underscore o una regex`);
  out.set(rule, regex(rule.replace(/^!/, ""), `${where} exported`));
}

export function compileLanguage(spec: LanguageSpec): CompiledLanguage {
  if (!spec || typeof spec !== "object") throw new LanguageSpecError("linguaggio non valido: serve un oggetto");
  if (typeof spec.id !== "string" || !/^[a-z0-9][a-z0-9_+-]{0,30}$/i.test(spec.id)) throw new LanguageSpecError(`id del linguaggio non valido: ${String(spec.id)}`);
  const where = `linguaggio ${spec.id}`;
  if (!Array.isArray(spec.extensions) || !spec.extensions.length) throw new LanguageSpecError(`${where}: servono le estensioni (es. [".rs"])`);
  const extensions = [...new Set(spec.extensions.map(normalizeExtension))];
  const exportRes = new Map<string, RegExp>();
  exportRegex(spec.exported, where, exportRes);
  const symbols = (spec.symbols ?? []).map((rule, i): CompiledSymbolRule => {
    const at = `${where} symbols[${i}]`;
    if (rule.scope !== undefined && !["any", "top", "member"].includes(rule.scope)) throw new LanguageSpecError(`${at}: scope deve essere any, top o member`);
    if (rule.opens !== undefined && !["container", "namespace"].includes(rule.opens)) throw new LanguageSpecError(`${at}: opens deve essere container o namespace`);
    exportRegex(rule.exported, at, exportRes);
    return {
      re: regex(rule.pattern, at), kind: String(rule.kind ?? "symbol").toLowerCase().slice(0, 24), name: group(rule.name, 1, at),
      ...(rule.kindGroup !== undefined ? { kindGroup: group(rule.kindGroup, 0, at) } : {}),
      ...(rule.container !== undefined ? { container: group(rule.container, 0, at) } : {}),
      scope: rule.scope ?? "any", ...(rule.opens ? { opens: rule.opens } : {}), symbol: rule.symbol !== false,
      ...(rule.exported !== undefined ? { exported: rule.exported } : {}),
    };
  });
  const resolveOf = (value: unknown, at: string): ImportResolve => {
    if (!RESOLVE.includes(value as ImportResolve)) throw new LanguageSpecError(`${at}: resolve deve essere ${RESOLVE.join(", ")}`);
    return value as ImportResolve;
  };
  const imports = (spec.imports ?? []).map((rule, i): CompiledImportRule => {
    const at = `${where} imports[${i}]`;
    return { re: regex(rule.pattern, at), group: group(rule.group, 1, at), resolve: resolveOf(rule.resolve, at) };
  });
  const b = spec.importBlock;
  const block = b ? { start: regex(b.start, `${where} importBlock.start`), end: regex(b.end, `${where} importBlock.end`),
    line: regex(b.line, `${where} importBlock.line`), group: group(b.group, 1, `${where} importBlock`), resolve: resolveOf(b.resolve, `${where} importBlock`) } : undefined;
  if (spec.blocks !== undefined && !["braces", "indent"].includes(spec.blocks)) throw new LanguageSpecError(`${where}: blocks deve essere braces o indent`);
  return {
    spec, id: spec.id, extensions, symbols, imports, ...(block ? { block } : {}),
    ...(spec.tests !== undefined ? { tests: regex(spec.tests, `${where} tests`) } : {}),
    stop: new Set(spec.stopNames ?? []), exportRes,
  };
}

export function maskSource(spec: LanguageSpec, source: string, keepStrings: boolean): string {
  const lineTokens = spec.lineComments ?? ["//"];
  const blocks = spec.blockComments ?? [["/*", "*/"]];
  const quotes = [...spec.quotes ?? ['"', "'"]].sort((a, b) => b.length - a.length);
  let out = "";
  let i = 0;
  outer: while (i < source.length) {
    for (const [open, close] of blocks) {
      if (!source.startsWith(open, i)) continue;
      const at = source.indexOf(close, i + open.length);
      const end = at < 0 ? source.length : at + close.length;
      out += blank(source.slice(i, end)); i = end;
      continue outer;
    }
    for (const token of lineTokens) {
      if (!source.startsWith(token, i)) continue;
      let end = source.indexOf("\n", i);
      if (end < 0) end = source.length;
      out += blank(source.slice(i, end)); i = end;
      continue outer;
    }
    if (spec.charLiterals && source[i] === "'") {
      const m = /^'(?:\\.[^'\n]{0,8}|[^'\\\n])'/.exec(source.slice(i, i + 12));
      if (m) { out += keepStrings ? m[0] : `'${blank(m[0].slice(1, -1))}'`; i += m[0].length; continue; }
      out += "'"; i++;
      continue;
    }
    for (const quote of quotes) {
      if (!source.startsWith(quote, i)) continue;
      const multi = quote.length > 1 || quote === "`";
      let j = i + quote.length;
      while (j < source.length && !source.startsWith(quote, j)) {
        if (source[j] === "\\" && quote !== "`") j++;
        else if (!multi && source[j] === "\n") break;
        j++;
      }
      const closed = source.startsWith(quote, j);
      const end = Math.min(source.length, j + (closed ? quote.length : 0));
      out += keepStrings ? source.slice(i, end) : quote + blank(source.slice(i + quote.length, j)) + (closed ? quote : "");
      i = end;
      continue outer;
    }
    out += source[i]; i++;
  }
  return out;
}


export interface GenericImport { readonly spec: string; readonly resolve: ImportResolve }
export interface GenericParsed {
  readonly file: string;
  readonly symbols: readonly CodeSymbol[];
  readonly imports: readonly GenericImport[];
  readonly isTest: boolean;
}

interface Scope { readonly depth: number; readonly kind: "container" | "namespace"; readonly prefix: string; entered: boolean; age: number }

function isExported(lang: CompiledLanguage, rule: ExportRule | undefined, line: string, name: string): boolean {
  if (rule === undefined || rule === "always") return true;
  if (rule === "capital") return /^[A-Z]/.test(name);
  if (rule === "no_underscore") return !name.startsWith("_");
  const re = lang.exportRes.get(rule);
  if (!re) return true;
  return rule.startsWith("!") ? !re.test(line) : re.test(line);
}

function signatureAt(lines: readonly string[], index: number): string {
  const parts: string[] = [];
  for (let k = index; k < Math.min(lines.length, index + 4); k++) {
    parts.push(lines[k]!.trim());
    if (/[{;]|:\s*$|=>/.test(lines[k]!)) break;
  }
  const joined = parts.join(" ").replace(/\s+/g, " ");
  const body = joined.indexOf("{");
  return (body > 0 ? joined.slice(0, body) : joined).trim().replace(/[:;=]\s*$/, "").slice(0, 200);
}

function declarationKind(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const kind = raw.trim().toLowerCase().replace(/\s+.*/, "");
  return kind === "@interface" ? "annotation" : kind || fallback;
}

export function isGenericTest(lang: CompiledLanguage, file: string): boolean {
  return !!lang.tests?.test(file);
}

export function parseGeneric(lang: CompiledLanguage, file: string, source: string): GenericParsed {
  const text = source.replace(/\r\n?/g, "\n");
  const masked = maskSource(lang.spec, text, false).split("\n");
  const plain = maskSource(lang.spec, text, true).split("\n");
  const indentMode = lang.spec.blocks === "indent";
  const symbols: CodeSymbol[] = [];
  const seen = new Set<string>();
  const stack: Scope[] = [];
  let depth = 0;
  for (let n = 0; n < masked.length; n++) {
    const line = masked[n]!;
    if (!line.trim()) continue;
    const lead = line.length - line.trimStart().length;
    const d = indentMode ? lead : depth;
    if (indentMode) while (stack.length && lead <= stack.at(-1)!.depth) stack.pop();
    else {
      while (stack.length) {
        const top = stack.at(-1)!;
        if (top.entered ? d < top.depth : ++top.age > 4) stack.pop(); else break;
      }
    }
    const inner = indentMode ? stack.at(-1) : [...stack].reverse().find((scope) => scope.entered);
    const atDecl = indentMode ? (inner ? true : lead === 0) : (inner ? d === inner.depth : d === 0);
    const member = inner?.kind === "container";
    const prefix = inner?.prefix ?? "";
    if (atDecl && line.length <= MAX_LINE) {
      for (const rule of lang.symbols) {
        if (rule.scope === "top" && member || rule.scope === "member" && !member) continue;
        const m = rule.re.exec(line);
        const name = m?.[rule.name];
        if (!m || !name || lang.stop.has(name)) continue;
        const container = rule.container !== undefined ? m[rule.container] : undefined;
        const full = container ? `${container}.${name}` : `${prefix}${name}`;
        if (rule.symbol) {
          const id = `${file}#${full}`;
          if (!seen.has(id)) {
            seen.add(id);
            symbols.push({ id, name: full, kind: declarationKind(rule.kindGroup !== undefined ? m[rule.kindGroup] : undefined, rule.kind) as CodeSymbol["kind"],
              file, exported: isExported(lang, rule.exported ?? lang.spec.exported, line, name), line: n + 1, signature: signatureAt(plain, n) });
          }
        }
        if (rule.opens) stack.push({ depth: indentMode ? lead : d + 1, kind: rule.opens, prefix: rule.opens === "container" ? `${full}.` : prefix, entered: indentMode, age: 0 });
        break;
      }
    }
    if (!indentMode) {
      for (const ch of line) { if (ch === "{") depth++; else if (ch === "}") depth = Math.max(0, depth - 1); }
      for (const scope of stack) if (!scope.entered && depth >= scope.depth) scope.entered = true;
    }
  }

  const imports: GenericImport[] = [];
  let inBlock = false;
  for (const line of plain) {
    if (line.length > MAX_LINE) continue;
    if (lang.block) {
      if (inBlock) {
        if (lang.block.end.test(line)) { inBlock = false; continue; }
        const m = lang.block.line.exec(line);
        if (m?.[lang.block.group]) imports.push({ spec: m[lang.block.group]!, resolve: lang.block.resolve });
        continue;
      }
      if (lang.block.start.test(line)) { inBlock = true; continue; }
    }
    for (const rule of lang.imports) {
      const m = rule.re.exec(line);
      if (m?.[rule.group]) { imports.push({ spec: m[rule.group]!.trim(), resolve: rule.resolve }); break; }
    }
  }
  return { file, symbols: symbols.sort((a, b) => a.line - b.line), imports, isTest: isGenericTest(lang, file) };
}


export interface GenericIndex {
  readonly files: ReadonlySet<string>;
  readonly byStem: ReadonlyMap<string, readonly string[]>;
  readonly byDir: ReadonlyMap<string, readonly string[]>;
}

const stripExt = (file: string) => file.replace(/\.[^./]+$/, "");
const parentDir = (file: string) => file.split("/").slice(0, -1).join("/");

export function genericIndex(files: Iterable<string>): GenericIndex {
  const all = new Set<string>();
  const byStem = new Map<string, string[]>();
  const byDir = new Map<string, string[]>();
  for (const file of files) {
    all.add(file);
    const stem = stripExt(file).split("/").pop() ?? file;
    byStem.set(stem, [...byStem.get(stem) ?? [], file]);
    byDir.set(parentDir(file), [...byDir.get(parentDir(file)) ?? [], file]);
  }
  return { files: all, byStem, byDir };
}

function shared(a: string, b: string): number {
  const x = a.split("/"), y = b.split("/");
  let n = 0;
  while (n < x.length && n < y.length && x[n] === y[n]) n++;
  return n;
}

function closest(from: string, list: readonly string[]): string | undefined {
  return [...list].sort((a, b) => shared(b, from) - shared(a, from) || a.length - b.length)[0];
}

function rustModuleDir(file: string): string {
  const name = file.split("/").pop() ?? file;
  return ["mod.rs", "lib.rs", "main.rs"].includes(name) ? parentDir(file) : stripExt(file);
}

function expandBraces(spec: string): string[] {
  const m = /^(.*?)\{([^{}]*)\}\s*$/.exec(spec);
  if (!m) return [spec];
  return m[2]!.split(",").map((part) => part.trim().split(/\s+as\s+/)[0]!.trim()).filter(Boolean)
    .map((part) => part === "self" ? m[1]!.replace(/(::|\.)$/, "") : `${m[1]}${part}`);
}

export function resolveGenericImport(lang: CompiledLanguage, from: string, imp: GenericImport, index: GenericIndex): string[] {
  const allowed = (file: string) => file !== from && lang.extensions.some((ext) => file.toLowerCase().endsWith(ext));
  const lookup = (path: string, exact: boolean): string[] => {
    const last = path.split("/").pop() ?? path;
    const fits = (file: string, target: string) => stripExt(file) === target || !exact && stripExt(file).endsWith(`/${target}`);
    return [
      ...(index.byStem.get(last) ?? []).filter((file) => allowed(file) && fits(file, path)),
      ...["mod", "index", "__init__", "lib"].flatMap((stem) => (index.byStem.get(stem) ?? []).filter((file) => allowed(file) && fits(file, `${path}/${stem}`))),
    ];
  };
  const dirFiles = (path: string, exact: boolean, cap: number): string[] => {
    const dirs = [...index.byDir.keys()].filter((dir) => dir === path || !exact && dir.endsWith(`/${path}`));
    const dir = closest(from, dirs);
    return dir === undefined ? [] : (index.byDir.get(dir) ?? []).filter((file) => allowed(file) && !isGenericTest(lang, file)).slice(0, cap);
  };
  switch (imp.resolve) {
    case "path": {
      const spec = imp.spec.replace(/\\/g, "/");
      const base = normalizeRelPath(`${parentDir(from)}/${spec}`);
      for (const candidate of [base, ...lang.extensions.map((ext) => base + ext)]) if (index.files.has(candidate) && allowed(candidate)) return [candidate];
      const suffix = [...index.files].filter((file) => allowed(file) && (file === spec || file.endsWith(`/${spec}`) || lang.extensions.some((ext) => file.endsWith(`/${spec}${ext}`))));
      const hit = closest(from, suffix);
      return hit ? [hit] : [];
    }
    case "rust-mod": {
      const dir = rustModuleDir(from);
      return [`${dir}/${imp.spec}.rs`, `${dir}/${imp.spec}/mod.rs`].filter((file) => index.files.has(file)).slice(0, 1);
    }
    case "dir": {
      const segs = imp.spec.split("/").filter(Boolean);
      if (segs.length < 2) return [];
      const min = segs[0]!.includes(".") ? 1 : 2;
      for (let k = segs.length; k >= min; k--) {
        const files = dirFiles(segs.slice(segs.length - k).join("/"), false, 12);
        if (files.length) return files;
      }
      return [];
    }
    default: {
      const out = new Set<string>();
      for (const spec of expandBraces(imp.spec)) {
        let segs = spec.split(/::|\\|\.|\//).map((seg) => seg.trim()).filter(Boolean);
        let base: string | undefined;
        let min = segs.length === 1 ? 1 : 2;
        if (segs[0] === "crate") { segs = segs.slice(1); min = 1; }
        else if (segs[0] === "self" || segs[0] === "super") {
          let dir = rustModuleDir(from);
          if (segs[0] === "self") segs = segs.slice(1);
          while (segs[0] === "super") { dir = parentDir(dir); segs = segs.slice(1); }
          base = dir; min = 1;
        }
        if (segs.at(-1) === "*") segs = segs.slice(0, -1);
        const crateRelative = spec.includes("::") && !base && segs.length >= 2 && !["std", "core", "alloc"].includes(segs[0]!);
        let found = false;
        for (let k = segs.length; k >= min && !found; k--) {
          const path = segs.slice(0, k).join("/");
          const hits = lookup(base ? (path ? `${base}/${path}` : base) : path, !!base);
          const hit = closest(from, hits);
          if (hit) { out.add(hit); found = true; }
        }
        if (!found && crateRelative) {
          const rest = segs.slice(1);
          for (let k = rest.length; k >= 1 && !found; k--) {
            const hit = closest(from, lookup(rest.slice(0, k).join("/"), false));
            if (hit) { out.add(hit); found = true; }
          }
        }
        for (let k = segs.length; k >= Math.max(min, 1) && !found; k--) {
          const path = segs.slice(0, k).join("/");
          const files = dirFiles(base ? `${base}/${path}` : path, !!base, 8);
          if (files.length) { for (const file of files) out.add(file); found = true; }
        }
      }
      return [...out];
    }
  }
}
