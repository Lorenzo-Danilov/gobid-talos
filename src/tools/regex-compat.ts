export interface CompiledPattern {
  readonly regex: RegExp;
  readonly notes: readonly string[];
}

export class PatternError extends Error {}

const INLINE_FLAGS = new Set(["i", "m", "s"]);

function takeLeadingFlags(pattern: string): { readonly flags: Set<string>; readonly rest: string; readonly unsupported: Set<string> } {
  const flags = new Set<string>();
  const unsupported = new Set<string>();
  let rest = pattern;
  for (;;) {
    const match = /^\(\?([a-zA-Z]*)(?:-([a-zA-Z]+))?\)/.exec(rest);
    if (!match) break;
    const on = match[1] ?? "";
    const off = match[2] ?? "";
    if (!on && !off) break;
    for (const flag of on) {
      if (INLINE_FLAGS.has(flag)) flags.add(flag);
      else unsupported.add(flag);
    }
    for (const flag of off) flags.delete(flag);
    rest = rest.slice(match[0].length);
  }
  return { flags, rest, unsupported };
}

function translateBody(pattern: string): { readonly body: string; readonly notes: string[] } {
  const notes: string[] = [];
  let body = pattern;

  if (/\(\?P</.test(body)) {
    body = body.replace(/\(\?P</g, "(?<");
    notes.push("gruppi (?P<nome>) tradotti in (?<nome>)");
  }
  if (/\\A/.test(body)) {
    body = body.replace(/\\A/g, "^");
    notes.push("\\A tradotto in ^");
  }
  if (/\\[zZ]/.test(body)) {
    body = body.replace(/\\[zZ]/g, "$");
    notes.push("\\z tradotto in $");
  }
  return { body, notes };
}

export function compileSearchPattern(pattern: string, opts: { readonly ignoreCase?: boolean } = {}): CompiledPattern {
  if (!pattern) throw new PatternError("pattern vuoto");
  const notes: string[] = [];
  const leading = takeLeadingFlags(pattern);
  if (leading.unsupported.size) {
    throw new PatternError(
      `flag inline non supportate in JavaScript: (?${[...leading.unsupported].join("")}). `
      + "Usa i parametri del tool (ignore_case) o riscrivi il pattern.",
    );
  }
  const flags = new Set(leading.flags);
  if (opts.ignoreCase) flags.add("i");
  if (leading.flags.size) {
    notes.push(`flag inline (?${[...leading.flags].join("")}) applicate come flag del motore`);
  }

  const translated = translateBody(leading.rest);
  notes.push(...translated.notes);

  const midPattern = /\(\?[a-zA-Z]*(?:-[a-zA-Z]+)?\)/.exec(translated.body);
  if (midPattern) {
    throw new PatternError(
      `flag inline ${midPattern[0]} in mezzo al pattern: JavaScript le accetta solo come flag globali. `
      + "Spostale all'inizio del pattern o usa ignore_case.",
    );
  }

  try {
    return { regex: new RegExp(translated.body, [...flags].sort().join("")), notes };
  } catch (err) {
    throw new PatternError((err as Error).message);
  }
}

export function wholeTextPrefilter(re: RegExp): RegExp | null {
  if (/\(\?<?[=!]/.test(re.source)) return null;
  const flags = [...new Set([...re.flags.replace(/[gy]/g, ""), "m"])].sort().join("");
  try { return new RegExp(re.source, flags); } catch { return null; }
}
