export interface SourceToken { readonly text: string; readonly literal?: boolean; readonly escaped?: boolean; readonly start?: number; readonly end?: number }

export function modSourceTokens(source: string): readonly SourceToken[] {
  if (Buffer.byteLength(source) > 512000) throw new Error("Modulo troppo grande per validare le dichiarazioni della mod");
  const tokens: SourceToken[] = [], controls: boolean[] = [];
  let at = 0, regexAllowed = true;
  const quoted = (quote: string): SourceToken => {
    const start = at; at++; let text = "", escaped = false;
    while (at < source.length) {
      const char = source[at++]!;
      if (char === quote) return { text, literal: true, escaped, start, end: at };
      if (char === "\\") { escaped = true; text += char + (source[at++] ?? ""); } else text += char;
    }
    throw new Error("Stringa non terminata nel modulo");
  };
  const regexEnd = (): number => {
    let cursor = at + 1, bracket = false;
    while (cursor < source.length && !/[\r\n]/.test(source[cursor]!)) {
      const char = source[cursor++]!;
      if (char === "\\") { cursor++; continue; }
      if (char === "[") bracket = true; else if (char === "]") bracket = false;
      else if (char === "/" && !bracket) { while (/[a-z]/i.test(source[cursor] ?? "")) cursor++; return cursor; }
    }
    return at + 1;
  };
  const template = (depth: number) => {
    at++;
    while (at < source.length) {
      const char = source[at++]!;
      if (char === "\\") { at++; continue; }
      if (char === "`") return;
      if (char === "$" && source[at] === "{") {
        at++; tokens.push({ text: "interpolation" }); regexAllowed = true;
        code(true, depth + 1); tokens.push({ text: "interpolation-end" });
      }
    }
    throw new Error("Template non terminato nel modulo");
  };
  function code(untilBrace = false, depth = 0): void {
    if (depth > 32) throw new Error("Template troppo annidato nel modulo");
    let braces = 0;
    while (at < source.length) {
    const char = source[at]!;
    if (char === "}" && untilBrace && !braces) { at++; return; }
    if (char === "{") braces++; else if (char === "}") braces--;
    if (/\s/.test(char)) { at++; continue; }
    if (source.startsWith("//", at) || at === 0 && source.startsWith("#!", at)) { while (at < source.length && source[at] !== "\n") at++; continue; }
    if (source.startsWith("/*", at)) { const end = source.indexOf("*/", at + 2); at = end < 0 ? source.length : end + 2; continue; }
    if (char === "'" || char === '"') { tokens.push(quoted(char)); regexAllowed = false; continue; }
    if (char === "`") { template(depth); tokens.push({ text: "template" }); regexAllowed = false; continue; }
    if (char === "/" && regexAllowed) { const end = regexEnd(); if (end > at + 1) { at = end; tokens.push({ text: "regex" }); regexAllowed = false; continue; } }
    if (/[a-zA-Z_$]/.test(char)) {
      const begin = at++; while (/[a-zA-Z_$0-9]/.test(source[at] ?? "")) at++;
      const text = source.slice(begin, at); tokens.push({ text }); regexAllowed = /^(return|throw|case|yield|await|else|do|in|of)$/.test(text); continue;
    }
    if (char === "(") { controls.push(/^(if|while|for|with|switch|catch)$/.test(tokens.at(-1)?.text ?? "")); regexAllowed = true; }
    else if (char === ")") regexAllowed = controls.pop() ?? false;
    else regexAllowed = !/[\]0-9.]/.test(char);
    tokens.push({ text: char }); at++;
  }
  }
  code();
  return tokens;
}
