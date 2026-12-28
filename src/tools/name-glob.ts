function closingBrace(glob: string, from: number): number {
  let depth = 0;
  for (let at = from; at < glob.length; at++) {
    if (glob[at] === "{") depth++;
    else if (glob[at] === "}" && --depth === 0) return at;
  }
  return -1;
}

function alternatives(body: string): readonly string[] {
  const out: string[] = [];
  let depth = 0, from = 0;
  for (let at = 0; at < body.length; at++) {
    if (body[at] === "{") depth++;
    else if (body[at] === "}") depth--;
    else if (body[at] === "," && !depth) { out.push(body.slice(from, at)); from = at + 1; }
  }
  return [...out, body.slice(from)];
}

function source(glob: string): string {
  let out = "";
  for (let at = 0; at < glob.length; at++) {
    const char = glob[at]!;
    if (char === "*") {
      if (glob[at + 1] === "*") { out += ".*"; at++; if (glob[at + 1] === "/") at++; }
      else out += "[^/]*";
    } else if (char === "?") out += "[^/]";
    else if (char === "{") {
      const end = closingBrace(glob, at), choices = end < 0 ? [] : alternatives(glob.slice(at + 1, end));
      if (choices.length > 1) { out += `(?:${choices.map(source).join("|")})`; at = end; } else out += "\\{";
    } else out += "\\^$+.()|}[]".includes(char) ? "\\" + char : char;
  }
  return out;
}

export function globToRegExp(glob: string): RegExp {
  return new RegExp(`^${source(glob)}$`);
}
