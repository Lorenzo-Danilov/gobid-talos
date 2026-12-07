import type { CodeSymbol } from "./code-graph-types.js";

export interface PyImport {
  readonly module: string;
  readonly level: number;
  readonly names: readonly string[];
}

export interface PyParsed {
  readonly file: string;
  readonly symbols: readonly CodeSymbol[];
  readonly imports: readonly PyImport[];
  readonly isTest: boolean;
}

export function isPythonFile(path: string): boolean {
  return /\.py$/i.test(path);
}

export function isPythonTest(file: string): boolean {
  const lower = file.toLowerCase();
  const name = lower.split("/").pop() ?? lower;
  return /^test_.*\.py$/.test(name) || /_test\.py$/.test(name) || name === "conftest.py" || /(^|\/)tests?\//.test(lower);
}

function blank(text: string): string {
  return text.replace(/[^\n]/g, " ");
}

export function maskPython(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "#") {
      let end = source.indexOf("\n", i);
      if (end < 0) end = source.length;
      out += blank(source.slice(i, end));
      i = end;
      continue;
    }
    if (ch === "\"" || ch === "'") {
      const triple = source.startsWith(ch.repeat(3), i);
      const quote = triple ? ch.repeat(3) : ch;
      let j = i + quote.length;
      while (j < source.length && !source.startsWith(quote, j)) {
        if (source[j] === "\\") j++;
        else if (!triple && source[j] === "\n") break;
        j++;
      }
      const end = Math.min(source.length, j + (source.startsWith(quote, j) ? quote.length : 0));
      const inner = source.slice(i + quote.length, Math.max(i + quote.length, end - (source.startsWith(quote, j) ? quote.length : 0)));
      out += quote + blank(inner) + (source.startsWith(quote, j) ? quote : "");
      i = end;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function signatureAt(lines: readonly string[], index: number): string {
  const parts: string[] = [];
  for (let k = index; k < Math.min(lines.length, index + 8); k++) {
    parts.push(lines[k]!.trim());
    if (/:\s*$/.test(lines[k]!)) break;
  }
  return parts.join(" ").replace(/\s+/g, " ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").replace(/:\s*$/, "").slice(0, 200);
}

export function parsePythonFile(file: string, source: string): PyParsed {
  const masked = maskPython(source.replace(/\r\n?/g, "\n"));
  const lines = masked.split("\n");
  const symbols: CodeSymbol[] = [];
  const seen = new Set<string>();
  const push = (symbol: CodeSymbol) => { if (!seen.has(symbol.id)) { seen.add(symbol.id); symbols.push(symbol); } };
  let currentClass: { name: string; indent: number; exported: boolean } | undefined;
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n]!;
    if (!line.trim()) continue;
    const indent = line.length - line.trimStart().length;
    if (currentClass && indent <= currentClass.indent && !/^\s*[@)\]]/.test(line)) currentClass = undefined;
    const cls = /^(\s*)class\s+([A-Za-z_]\w*)/.exec(line);
    if (cls && indent === 0) {
      const name = cls[2]!;
      const exported = !name.startsWith("_");
      push({ id: `${file}#${name}`, name, kind: "class", file, exported, line: n + 1, signature: signatureAt(lines, n) });
      currentClass = { name, indent, exported };
      continue;
    }
    const def = /^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/.exec(line);
    if (def) {
      const name = def[2]!;
      if (indent === 0) push({ id: `${file}#${name}`, name, kind: "function", file, exported: !name.startsWith("_"), line: n + 1, signature: signatureAt(lines, n) });
      else if (currentClass && indent > currentClass.indent) {
        const full = `${currentClass.name}.${name}`;
        push({ id: `${file}#${full}`, name: full, kind: "method", file, exported: currentClass.exported && !name.startsWith("_"), line: n + 1, signature: signatureAt(lines, n) });
      }
      continue;
    }
    if (indent === 0) {
      const constant = /^([A-Z][A-Z0-9_]*)\s*(?::[^=\n]+)?=(?!=)/.exec(line);
      if (constant) { push({ id: `${file}#${constant[1]}`, name: constant[1]!, kind: "const", file, exported: true, line: n + 1, signature: line.trim().slice(0, 200) }); continue; }
      const variable = /^([a-z_]\w*)\s*(?::[^=\n]+)?=(?!=)/.exec(line);
      if (variable) push({ id: `${file}#${variable[1]}`, name: variable[1]!, kind: "variable", file, exported: false, line: n + 1, signature: line.trim().slice(0, 200) });
    }
  }

  const imports: PyImport[] = [];
  for (const m of masked.matchAll(/^[ \t]*from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+(\([^)]*\)|[^\n]+)/gm)) {
    const names = m[3]!.replace(/[()\\]/g, " ").split(",").map((part) => part.trim().split(/\s+as\s+/)[0]!.trim()).filter((name) => /^\w+$/.test(name));
    imports.push({ module: m[2]!, level: m[1]!.length, names });
  }
  for (const m of masked.matchAll(/^[ \t]*import[ \t]+([^\n]+)/gm)) {
    for (const part of m[1]!.split(",")) {
      const module = part.trim().split(/\s+as\s+/)[0]!.trim();
      if (/^[\w.]+$/.test(module)) imports.push({ module, level: 0, names: [] });
    }
  }
  return { file, symbols: symbols.sort((a, b) => a.line - b.line), imports, isTest: isPythonTest(file) };
}


export interface PythonModuleIndex {
  readonly known: ReadonlySet<string>;
  readonly byLast: ReadonlyMap<string, readonly string[]>;
}

export function pythonModuleIndex(files: Iterable<string>): PythonModuleIndex {
  const known = new Set<string>();
  const byLast = new Map<string, string[]>();
  for (const file of files) {
    if (!isPythonFile(file)) continue;
    known.add(file);
    const module = file.replace(/\.py$/i, "").replace(/\/__init__$/, "");
    const last = module.split("/").pop() ?? module;
    byLast.set(last, [...byLast.get(last) ?? [], module]);
  }
  return { known, byLast };
}

function fileOfModule(index: PythonModuleIndex, module: string): string | undefined {
  for (const candidate of [`${module}.py`, `${module}/__init__.py`]) if (index.known.has(candidate)) return candidate;
  return undefined;
}

function commonPrefix(a: string, b: string): number {
  const x = a.split("/"), y = b.split("/");
  let n = 0;
  while (n < x.length && n < y.length && x[n] === y[n]) n++;
  return n;
}

function absoluteModule(index: PythonModuleIndex, from: string, dotted: string): string | undefined {
  const path = dotted.replace(/\./g, "/");
  const last = path.split("/").pop() ?? path;
  const matches = (index.byLast.get(last) ?? []).filter((module) => module === path || module.endsWith(`/${path}`));
  if (!matches.length) return undefined;
  const best = [...matches].sort((a, b) => commonPrefix(b, from) - commonPrefix(a, from) || a.length - b.length)[0]!;
  return fileOfModule(index, best);
}

export function resolvePythonImport(from: string, imp: PyImport, index: PythonModuleIndex): string[] {
  const out = new Set<string>();
  if (imp.level > 0) {
    const dir = from.split("/").slice(0, -1);
    const up = dir.slice(0, Math.max(0, dir.length - (imp.level - 1)));
    const base = [...up, ...imp.module.split(".").filter(Boolean)].join("/");
    const module = base ? fileOfModule(index, base) : undefined;
    if (module) out.add(module);
    for (const name of imp.names) {
      const sub = fileOfModule(index, base ? `${base}/${name}` : name);
      if (sub) out.add(sub);
    }
  } else if (imp.module) {
    const module = absoluteModule(index, from, imp.module);
    if (module) out.add(module);
    for (const name of imp.names) {
      const sub = absoluteModule(index, from, `${imp.module}.${name}`);
      if (sub) out.add(sub);
    }
  }
  out.delete(from);
  return [...out];
}
