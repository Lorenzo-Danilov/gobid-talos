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

function stripComments(source: string): string {
  let s = source.replace(/\/\*[\s\S]*?\*\//g, "");
  s = s.replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  return s;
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
      names: dedupe(names),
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

function signatureOf(line: string): string {
  const trimmed = line.trim().replace(/\s+/g, " ");
  const body = trimmed.search(/[{]/);
  const sig = body > 0 ? trimmed.slice(0, body).trim() : trimmed;
  return sig.replace(/\s*=\s*$/, "").slice(0, 200);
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

  const lineOf = (offset: number): number => {
    let n = 1;
    for (let i = 0; i < offset && i < source.length; i++) if (source[i] === "\n") n++;
    return n;
  };

  for (const p of GLOBAL_PATTERNS) {
    for (const m of source.matchAll(p.re)) {
      const name = m[2];
      if (!name) continue;
      const id = symbolId(file, name);
      if (seen.has(id)) continue;
      seen.add(id);
      const line = lineOf(m.index ?? 0);
      const tail = source.slice(m.index ?? 0);
      out.push({
        id,
        name,
        kind: p.kind,
        file,
        exported: !!m[1],
        line,
        signature: signatureOf(tail),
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
    const tail = source.slice(m.index ?? 0);
    out.push({
      id,
      name,
      kind: ARROW_OR_FN.test(tail.slice(0, 200)) ? "function" : "const",
      file,
      exported: true,
      line,
      signature: signatureOf(tail),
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
  return dedupe(parsed.symbols.filter((s) => s.exported).map((s) => s.name));
}

function dedupe(values: readonly string[]): string[] {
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
