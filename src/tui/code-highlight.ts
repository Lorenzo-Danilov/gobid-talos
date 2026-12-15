export type CodeToken = "keyword" | "comment" | "string" | "number" | "function" | "type" | "property" | "operator" | "punctuation" | "literal" | "text";

export type CodePainter = (kind: CodeToken, text: string) => string;

const KEYWORDS = new Set(("abstract as async await break case catch class const continue def default defer del delete do elif else enum export extends "
  + "except final finally fn for from func function go if impl implements import in instanceof interface is lambda let loop match mod "
  + "module mut namespace new not or and package pass private protected pub public raise readonly return select static struct super "
  + "switch throw throws trait try type typeof use using var void where while with yield").split(" "));
const LITERALS = new Set(["true", "false", "null", "undefined", "None", "True", "False", "nil", "this", "self", "NaN", "Infinity"]);
const HASH_COMMENTS = new Set(["python", "py", "ruby", "rb", "yaml", "yml", "toml", "ini", "r", "perl", "pl", "elixir", "ex", "dockerfile", "makefile", "make", "conf", "nix"]);
const DASH_COMMENTS = new Set(["sql", "lua", "haskell", "hs"]);

const TOKEN = /(\/\/.*$|\/\*.*?(?:\*\/|$)|<!--.*?(?:-->|$)|#.*$|--.*$|"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|`(?:\\.|[^`\\])*`?|\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|[A-Za-z_$][\w$]*|=>|[-+*/%=!<>&|^~?:]+|[{}()[\];,.])/;

function commentStart(token: string, lang: string): boolean {
  if (token.startsWith("//") || token.startsWith("/*") || token.startsWith("<!--")) return !["json", "python", "py", "yaml", "yml", "toml"].includes(lang) || token.startsWith("<!--") && ["html", "xml", "svg", "vue", "md", "markdown"].includes(lang);
  if (token.startsWith("#")) return HASH_COMMENTS.has(lang);
  if (token.startsWith("--")) return DASH_COMMENTS.has(lang);
  return false;
}

export function highlightCode(line: string, lang: string, paint: CodePainter): string {
  const language = lang.toLowerCase();
  const parts: string[] = [];
  let rest = line;
  while (rest) {
    const match = TOKEN.exec(rest);
    if (!match) { parts.push(paint("text", rest)); break; }
    if (match.index) parts.push(paint("text", rest.slice(0, match.index)));
    const token = match[0];
    const after = rest.slice(match.index + token.length);
    if (/^(?:\/\/|\/\*|<!--|#|--)/.test(token)) {
      if (commentStart(token, language)) { parts.push(paint("comment", token)); rest = after; continue; }
      const head = token.startsWith("<!--") ? "<!" : token.slice(0, token.startsWith("#") ? 1 : 2);
      parts.push(paint(/^[-/*]/.test(head) ? "operator" : "punctuation", head));
      rest = token.slice(head.length) + after;
      continue;
    }
    parts.push(paint(tokenKind(token, after, language), token));
    rest = after;
  }
  return parts.join("");
}

function tokenKind(token: string, after: string, language: string): CodeToken {
  if (/^["'`]/.test(token)) return /^\s*:(?!:)/.test(after) && ["json", "jsonc", "yaml", "yml", "js", "javascript", "ts", "typescript", "python", "py"].includes(language) ? "property" : "string";
  if (/^(?:0x|\d)/.test(token)) return "number";
  if (/^[A-Za-z_$]/.test(token)) {
    if (LITERALS.has(token)) return "literal";
    if (KEYWORDS.has(token) && language !== "json") return "keyword";
    if (/^\s*\(/.test(after)) return "function";
    if (/^[A-Z][a-z]/.test(token)) return "type";
    if (/^\s*:(?!:)/.test(after) && ["yaml", "yml"].includes(language)) return "property";
    return "text";
  }
  if (/^[{}()[\];,.]$/.test(token)) return "punctuation";
  return "operator";
}
