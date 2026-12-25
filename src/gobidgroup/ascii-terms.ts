export function asciiTerms(text: string, stop: ReadonlySet<string>): string[] {
  return (text.toLowerCase().match(/[a-z0-9_./-]{2,}/g) ?? []).filter((term) => !stop.has(term));
}

export function splitTerms(values: readonly (string | undefined)[], whole: RegExp, separators: RegExp): string[] {
  const terms = new Set<string>();
  const add = (raw: string): void => {
    const term = raw.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
    if (term.length >= 2) terms.add(term);
  };
  for (const value of values) for (const word of value?.toLowerCase().match(whole) ?? []) {
    add(word);
    for (const part of word.split(separators)) add(part);
  }
  return [...terms];
}
