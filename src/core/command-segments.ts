const FILTERS = new Set(["wc", "head", "tail", "grep", "egrep", "fgrep", "rg", "sort", "uniq", "cut", "tr", "cat", "nl", "tac", "rev", "column", "jq", "fold", "fmt", "paste", "comm", "diff", "md5sum", "sha256sum", "base64", "od", "xxd"]);
const CHANGES_SHELL = new Set(["alias", "unalias", "trap", "hash", "export", "declare", "typeset", "local", "readonly", "set", "unset", "shopt", "enable", "bind", "complete", "read", "mapfile", "readarray", "printf", "let", "function", "if", "then", "elif", "else", "fi", "for", "while", "until", "do", "done", "case", "esac", "select", "[[", "{", "}"]);

export function plainSegments(command: string): readonly { readonly text: string; readonly piped: boolean }[] | undefined {
  const out: { text: string; piped: boolean }[] = [];
  let text = "", quote = "", piped = false;
  for (let at = 0; at < command.length; at++) {
    const char = command[at]!;
    if (/[$`\\\r\n]/.test(char)) return undefined;
    if (quote) { if (char === quote) quote = ""; text += char; continue; }
    if (char === "'" || char === '"') { quote = char; text += char; continue; }
    if (/[(){}<#]/.test(char)) return undefined;
    if (char === ">" || char === "&" && command[at + 1] === ">") {
      while (/[>&|]/.test(command[at + 1] ?? "")) at++;
      text += " ";
      continue;
    }
    if (!/[;&|]/.test(char)) { text += char; continue; }
    out.push({ text, piped });
    const double = command[at + 1] === char;
    if (double) at++;
    if (/[;&|]/.test(command[at + 1] ?? "")) return undefined;
    piped = char === "|" && !double;
    text = "";
  }
  if (quote) return undefined;
  const last = text.trim() ? [...out, { text, piped }] : out;
  return last.every(segment => segment.text.trim()) ? last : undefined;
}

export function harmlessSegment(program: string, piped: boolean): boolean {
  return program !== "" && !CHANGES_SHELL.has(program) && (!piped || FILTERS.has(program));
}
