export const FRONTMATTER_LIMIT = 64_000;

export function parseFrontmatterDocument(text: string): { fields: Record<string, unknown>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(text);
  if (!match) return { fields: {}, body: text };
  const head = match[1]!;
  if (head.length > FRONTMATTER_LIMIT) throw new Error("Frontmatter troppo grande");
  const lines = head.split(/\r?\n/); let cursor = 0, nodes = 0;
  const indent = (line: string) => line.match(/^ */)![0].length;
  const scalar = (raw: string): unknown => {
    const source = raw.trim();
    const value = /^[\"\']/.test(source) ? source.replace(/([\"\'])\s+#.*$/, "$1") : source.replace(/\s+#.*$/, "");
    if (/^[!&*]/.test(value)) throw new Error("Tag e alias YAML non supportati");
    if (value.startsWith('"')) { try { return JSON.parse(value); } catch { throw new Error("Stringa YAML non valida"); } }
    if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
    if (value === "true" || value === "false") return value === "true";
    if (value === "null" || value === "~") return null;
    if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
    if (value.startsWith("[")) {
      try { return JSON.parse(value); } catch {
        if (!value.endsWith("]")) throw new Error("Lista YAML non valida");
        return value.slice(1, -1).split(/,(?=(?:[^'"]|'[^']*'|"[^"]*")*$)/).filter(s => s.trim()).map(scalar);
      }
    }
    if (value.startsWith("{")) { try { return JSON.parse(value); } catch { throw new Error("Usa JSON per un oggetto inline nel frontmatter"); } }
    return value;
  };
  const meaningful = () => { while (cursor < lines.length && (!lines[cursor]!.trim() || lines[cursor]!.trimStart().startsWith("#"))) cursor++; };
  const block = (level: number, depth: number): unknown => {
    if (depth > 20) throw new Error("Frontmatter troppo annidato");
    meaningful();
    const list = /^-\s/.test(lines[cursor]?.trimStart() ?? "");
    const result: unknown[] | Record<string, unknown> = list ? [] : {};
    const field = (target: Record<string, unknown>, source: string, fieldLevel: number) => {
      const pair = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(source);
      if (!pair || ["__proto__", "constructor", "prototype"].includes(pair[1]!)) throw new Error("Campo YAML non valido");
      const key = pair[1]!, value = pair[2]!;
      if (Object.hasOwn(target, key)) throw new Error(`Campo duplicato: ${key}`);
      if (/^[|>][-+]?$/.test(value)) {
        const content: string[] = [];
        while (cursor < lines.length && (!lines[cursor]!.trim() || indent(lines[cursor]!) > fieldLevel)) content.push(lines[cursor++]!);
        const margin = Math.min(...content.filter(line => line.trim()).map(indent));
        target[key] = content.map(line => line.slice(Number.isFinite(margin) ? margin : 0)).join(value.startsWith(">") ? " " : "\n") + (value.endsWith("-") ? "" : "\n");
      } else if (value.trim()) target[key] = scalar(value);
      else { meaningful(); target[key] = cursor < lines.length && indent(lines[cursor]!) > fieldLevel ? block(indent(lines[cursor]!), depth + 1) : {}; }
    };
    while (cursor < lines.length) {
      meaningful(); if (cursor >= lines.length || indent(lines[cursor]!) < level) break;
      if (indent(lines[cursor]!) !== level || ++nodes > 5000) throw new Error("Indentazione YAML non valida");
      const line = lines[cursor++]!.slice(level);
      if (list) {
        if (!/^-(?:\s|$)/.test(line)) throw new Error("Lista YAML non valida");
        const value = line.slice(1).trimStart();
        if (/^[A-Za-z0-9_.-]+\s*:\s/.test(value) || /^[A-Za-z0-9_.-]+:$/.test(value)) {
          const row: Record<string, unknown> = {}; field(row, value, level + 2);
          while (cursor < lines.length) {
            meaningful(); if (cursor >= lines.length || indent(lines[cursor]!) <= level) break;
            if (indent(lines[cursor]!) !== level + 2) throw new Error("Indentazione YAML non valida");
            field(row, lines[cursor++]!.slice(level + 2), level + 2);
          }
          (result as unknown[]).push(row);
        } else (result as unknown[]).push(scalar(value));
      } else field(result as Record<string, unknown>, line, level);
    }
    return result;
  };
  const fields = block(0, 0);
  if (Array.isArray(fields)) throw new Error("Il frontmatter deve essere un oggetto");
  return { fields: fields as Record<string, unknown>, body: match[2] ?? "" };
}
