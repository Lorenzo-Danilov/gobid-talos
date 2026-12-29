const REGEX_BEFORE = new Set(["", "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);

export function blank(text: string): string {
  return text.replace(/[^\n]/g, " ");
}

function moduleSpecifier(source: string, at: number): boolean {
  const before = source.slice(Math.max(0, at - 24), at).replace(/\s+$/, "");
  return /(?:\bfrom|\bimport|\bimport\s*\(|\brequire\s*\()$/.test(before);
}

export function maskStringsAndComments(source: string): string {
  let out = "";
  let i = 0;
  let last = "";
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];
    let end = -1;
    let keep = false;
    if (ch === "/" && next === "/") {
      end = source.indexOf("\n", i);
      if (end < 0) end = source.length;
    } else if (ch === "/" && next === "*") {
      const close = source.indexOf("*/", i + 2);
      end = close < 0 ? source.length : close + 2;
    } else if (ch === "\"" || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < source.length && source[j] !== ch) {
        if (source[j] === "\\") j++;
        else if (ch !== "`" && source[j] === "\n") break;
        j++;
      }
      end = Math.min(source.length, j + 1);
      keep = ch !== "`" && moduleSpecifier(source, i);
      if (!keep) { out += ch + blank(source.slice(i + 1, end - 1)) + (end - 1 > i ? source[end - 1]! : ""); i = end; last = ch; continue; }
    } else if (ch === "/" && REGEX_BEFORE.has(last)) {
      let j = i + 1;
      let inClass = false;
      while (j < source.length && source[j] !== "\n") {
        const c = source[j]!;
        if (c === "\\") j++;
        else if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) break;
        j++;
      }
      if (source[j] === "/") {
        end = j + 1;
        out += "/" + blank(source.slice(i + 1, j)) + "/";
        i = end; last = "/";
        continue;
      }
    }
    if (end >= 0) {
      const chunk = source.slice(i, end);
      out += keep ? chunk : blank(chunk);
      i = end;
      continue;
    }
    out += ch;
    if (!/\s/.test(ch)) last = /[\w$]/.test(ch) ? "a" : ch;
    i++;
  }
  return out;
}
