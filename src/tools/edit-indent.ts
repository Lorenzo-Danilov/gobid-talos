type IndentRule = (indent: string) => string | undefined;
type Pair = readonly [old: string, file: string];

const DEFAULT_STEP = 4;

export const indentOf = (line: string): string => /^[ \t]*/.exec(line)![0];

export function indentAdapter(old: readonly string[], file: readonly string[], next: readonly string[], whole: readonly string[]): (line: string) => string | undefined {
  const found = old.flatMap((line, index): readonly Pair[] => line.trim() ? [[indentOf(line), indentOf(file[index]!)]] : []);
  const restyle = restyled(found, [...old, ...next], whole);
  const pairs = found.map(([before, after]) => [restyle(before), after] as const);
  const known = pairs.every((pair): pair is Pair => pair[0] !== undefined) ? pairs : [];
  const rule = shifted(known) ?? unshifted(known) ?? scaled(known) ?? listed(known);
  return line => {
    if (!line.trim()) return "";
    const indent = indentOf(line), styled = restyle(indent), adapted = styled === undefined ? undefined : rule(styled);
    return adapted === undefined ? undefined : adapted + line.slice(indent.length);
  };
}

function stepOf(lines: readonly string[]): number {
  const depths = [...new Set(lines.filter(line => line.trim()).map(line => indentOf(line)).filter(indent => !indent.includes("\t")).map(indent => indent.length))].sort((a, b) => a - b);
  const steps = depths.map((depth, index) => depth - (depths[index - 1] ?? 0)).filter(step => step > 1);
  return steps.length ? Math.min(...steps) : DEFAULT_STEP;
}

function restyled(pairs: readonly Pair[], written: readonly string[], whole: readonly string[]): IndentRule {
  const indents = pairs.map(([, after]) => after).filter(Boolean);
  if (!indents.length) return indent => indent;
  if (indents.every(indent => /^\t+$/.test(indent))) {
    const step = stepOf(written);
    return indent => !indent.includes(" ") ? indent : /^ +$/.test(indent) && indent.length % step === 0 ? "\t".repeat(indent.length / step) : undefined;
  }
  if (indents.every(indent => /^ +$/.test(indent))) {
    const step = stepOf(whole);
    return indent => !indent.includes("\t") ? indent : /^\t+$/.test(indent) ? " ".repeat(indent.length * step) : undefined;
  }
  return indent => indent;
}

function shifted(pairs: readonly Pair[]): IndentRule | undefined {
  const [first] = pairs;
  if (!first || !first[1].endsWith(first[0])) return undefined;
  const added = first[1].slice(0, first[1].length - first[0].length);
  return pairs.every(([old, file]) => file === added + old) ? indent => added + indent : undefined;
}

function unshifted(pairs: readonly Pair[]): IndentRule | undefined {
  const [first] = pairs;
  if (!first || !first[0].endsWith(first[1])) return undefined;
  const extra = first[0].slice(0, first[0].length - first[1].length);
  return pairs.every(([old, file]) => old === extra + file) ? indent => indent.startsWith(extra) ? indent.slice(extra.length) : undefined : undefined;
}

function scaled(pairs: readonly Pair[]): IndentRule | undefined {
  const deep = pairs.find(([old, file]) => old && file);
  if (!deep || pairs.some(([old, file]) => /\t/.test(old + file))) return undefined;
  const ratio = deep[1].length / deep[0].length;
  return pairs.every(([old, file]) => file.length === old.length * ratio)
    ? indent => Number.isInteger(indent.length * ratio) ? " ".repeat(indent.length * ratio) : undefined : undefined;
}

function listed(pairs: readonly Pair[]): IndentRule {
  return indent => {
    const files = new Set(pairs.filter(([old]) => old === indent).map(([, file]) => file));
    return files.size === 1 ? [...files][0] : undefined;
  };
}
