export function asciiTerms(text: string, stop: ReadonlySet<string>): string[] {
  return (text.toLowerCase().match(/[a-z0-9_./-]{2,}/g) ?? []).filter((term) => !stop.has(term));
}
