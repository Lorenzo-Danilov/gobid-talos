import {
  type CodeImport,
  type CodeSymbol,
  type ParsedFile,
  type SymbolKind,
  symbolId,
} from "./code-graph-types.js";

export function isTestFile(file: string): boolean {
  const f = file.replace(/\\/g, "/").toLowerCase();
  return (
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(f) ||
    /(^|\/)(test|tests|__tests__|spec)\//.test(f)
  );
}

function stripBlockComments(source: string): string {
  const kept: string[] = [];
  let from = 0;
  for (;;) {
    const open = source.indexOf("/*", from);
    if (open < 0) break;
    const close = source.indexOf("*/", open + 2);
    if (close < 0) break;
    kept.push(source.slice(from, open));
    from = close + 2;
  }
  kept.push(source.slice(from));
  return kept.join("");
}

function stripComments(source: string): string {
  return stripBlockComments(source).replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

const IMPORT_RE =
  /import\s+(?:type\s+)?(?:([\w$]+)\s*,?\s*)?(?:\{([^}]*)\})?\s*(?:\*\s+as\s+([\w$]+))?\s*(?:from\s*)?["']([^"']+)["']/g;

const REEXPORT_RE = /export\s+(?:\*|\{([^}]*)\})\s+from\s+["']([^"']+)["']/g;

function parseImports(source: string): CodeImport[] {
  const out: CodeImport[] = [];
  const seen = new Set<string>();
  const pushImport = (module: string, names: string[]) => {
    const key = `${module}::${names.join(",")}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      file: "",
      module,
      names: dedupeTrimmed(names),
      external: !module.startsWith("."),
    });
  };

  for (const m of source.matchAll(IMPORT_RE)) {
    const def = m[1];
    const braced = m[2];
    const ns = m[3];
    const module = m[4] ?? "";
    if (!module) continue;
    const names: string[] = [];
    if (def) names.push(def);
    if (ns) names.push(ns);
    if (braced) {
      for (const part of braced.split(",")) {
        const name = part.trim().split(/\s+as\s+/)[0]?.trim();
        if (name) names.push(name.replace(/^type\s+/, ""));
      }
    }
    pushImport(module, names);
  }

  for (const m of source.matchAll(REEXPORT_RE)) {
    const braced = m[1];
    const module = m[2] ?? "";
    if (!module) continue;
    const names: string[] = [];
    if (braced) {
      for (const part of braced.split(",")) {
        const name = part.trim().split(/\s+as\s+/)[0]?.trim();
        if (name) names.push(name);
      }
    }
    pushImport(module, names);
  }

  return out;
}

interface SymbolPattern {
  readonly re: RegExp;
  readonly kind: SymbolKind;
}

const SYMBOL_PATTERNS: readonly SymbolPattern[] = [
  { re: /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)/, kind: "function" },
  { re: /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([\w$]+)/, kind: "class" },
  { re: /^\s*(?:export\s+)?interface\s+([\w$]+)/, kind: "interface" },
  { re: /^\s*(?:export\s+)?type\s+([\w$]+)\s*[=<]/, kind: "type" },
  { re: /^\s*(?:export\s+)?(?:const\s+)?enum\s+([\w$]+)/, kind: "enum" },
  { re: /^\s*(?:export\s+)?const\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:function|\([^)]*\)\s*(?::[^=]*)?=>|[\w$]+\s*=>)/, kind: "function" },
  { re: /^\s*(?:export\s+)?const\s+([\w$]+)\s*[:=]/, kind: "const" },
  { re: /^\s*(?:export\s+)?(?:let|var)\s+([\w$]+)\s*[:=]/, kind: "variable" },
];

const SIGNATURE_LIMIT = 200;
const SIGNATURE_TAIL = 3;
const HEAD_WINDOW = 512;

function collapsed(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function signatureOf(line: string): string {
  const trimmed = collapsed(line);
  const body = trimmed.search(/[{]/);
  const sig = body > 0 ? trimmed.slice(0, body).trim() : trimmed;
  return sig.replace(/\s*=\s*$/, "").slice(0, SIGNATURE_LIMIT);
}

function declarationHead(source: string, from: number): string {
  for (let size = HEAD_WINDOW; ; size *= 2) {
    const window = source.slice(from, from + size);
    const brace = window.indexOf("{");
    if (brace >= 0) return window.slice(0, brace).trim() ? window.slice(0, brace + 1) : source.slice(from);
    if (from + size >= source.length) return window;
    if (collapsed(window).length >= SIGNATURE_LIMIT + SIGNATURE_TAIL) return window;
  }
}

function lineBreaks(source: string): readonly number[] {
  const breaks: number[] = [];
  for (let at = source.indexOf("\n"); at >= 0; at = source.indexOf("\n", at + 1)) breaks.push(at);
  return breaks;
}

function isExportedLine(line: string): boolean {
  return /^\s*export\b/.test(line);
}

const GLOBAL_PATTERNS: readonly SymbolPattern[] = [
  { re: /(export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)/g, kind: "function" },
  { re: /(export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([\w$]+)/g, kind: "class" },
  { re: /(export\s+)?interface\s+([\w$]+)/g, kind: "interface" },
  { re: /(export\s+)?(?:const\s+)?enum\s+([\w$]+)/g, kind: "enum" },
];

const ARROW_OR_FN = /=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]*)?=>|[\w$]+\s*=>)/;

function parseSymbols(file: string, source: string): CodeSymbol[] {
  const lines = source.split("\n");
  const out: CodeSymbol[] = [];
  const seen = new Set<string>();

  const breaks = lineBreaks(source);
  const lineOf = (offset: number): number => {
    let low = 0;
    let high = breaks.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (breaks[mid]! < offset) low = mid + 1;
      else high = mid;
    }
    return low + 1;
  };

  for (const p of GLOBAL_PATTERNS) {
    for (const m of source.matchAll(p.re)) {
      const name = m[2];
      if (!name) continue;
      const id = symbolId(file, name);
      if (seen.has(id)) continue;
      seen.add(id);
      const line = lineOf(m.index ?? 0);
      out.push({
        id,
        name,
        kind: p.kind,
        file,
        exported: !!m[1],
        line,
        signature: signatureOf(declarationHead(source, m.index ?? 0)),
      });
    }
  }

  const LINE_PATTERNS = SYMBOL_PATTERNS.filter((p) => p.kind === "type" || p.kind === "const" || p.kind === "variable" || p.kind === "function");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    for (const p of LINE_PATTERNS) {
      const m = p.re.exec(line);
      if (!m) continue;
      const name = m[1];
      if (!name) continue;
      const id = symbolId(file, name);
      if (seen.has(id)) break;
      seen.add(id);
      out.push({
        id,
        name,
        kind: p.kind,
        file,
        exported: isExportedLine(line),
        line: i + 1,
        signature: signatureOf(line),
      });
      break;
    }
  }

  for (const m of source.matchAll(/(export\s+)(?:const|let|var)\s+([\w$]+)/g)) {
    const name = m[2];
    if (!name) continue;
    const id = symbolId(file, name);
    if (seen.has(id)) continue;
    seen.add(id);
    const line = lineOf(m.index ?? 0);
    const from = m.index ?? 0;
    out.push({
      id,
      name,
      kind: ARROW_OR_FN.test(source.slice(from, from + 200)) ? "function" : "const",
      file,
      exported: true,
      line,
      signature: signatureOf(declarationHead(source, from)),
    });
  }

  out.sort((a, b) => a.line - b.line);

  for (const m of source.matchAll(/export\s+\{([^}]*)\}\s*;?/g)) {
    const inner = m[1] ?? "";
    if (/\bfrom\b/.test(source.slice(m.index ?? 0, (m.index ?? 0) + (m[0]?.length ?? 0) + 20))) {
    }
    for (const part of inner.split(",")) {
      const name = part.trim().split(/\s+as\s+/)[0]?.trim();
      if (!name) continue;
      const id = symbolId(file, name);
      const found = out.find((s) => s.id === id);
      if (found && !found.exported) {
        const idx = out.indexOf(found);
        out[idx] = { ...found, exported: true };
      }
    }
  }

  return out;
}

export function parseSource(file: string, source: string): ParsedFile {
  const clean = stripComments(source);
  const symbols = parseSymbols(file, clean);
  const imports = parseImports(clean).map((i) => ({ ...i, file }));
  return {
    file,
    symbols,
    imports,
    isTest: isTestFile(file),
  };
}

export function publicApiOf(parsed: ParsedFile): readonly string[] {
  return dedupeTrimmed(parsed.symbols.filter((s) => s.exported).map((s) => s.name));
}

function dedupeTrimmed(values: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of values) {
    const t = (v ?? "").trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}
