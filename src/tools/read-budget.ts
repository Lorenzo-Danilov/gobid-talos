export const READ_MAX_CHARS = 100_000;
export const READ_LARGE_MAX_CHARS = 400_000;

export interface FittedLines {
  readonly lines: readonly string[];
  readonly cutByBudget: boolean;
  readonly lineTruncated: boolean;
}

export function readCharBudget(allowLarge: boolean): number {
  return allowLarge ? READ_LARGE_MAX_CHARS : READ_MAX_CHARS;
}

export function fitLines(lines: readonly string[], budget: number): FittedLines {
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    const cost = line.length + (kept.length ? 1 : 0);
    if (used + cost > budget) {
      if (!kept.length) return { lines: [line.slice(0, budget)], cutByBudget: true, lineTruncated: true };
      return { lines: kept, cutByBudget: true, lineTruncated: false };
    }
    kept.push(line);
    used += cost;
  }
  return { lines: kept, cutByBudget: false, lineTruncated: false };
}

export function readRangeNote(
  start: number, shown: number, total: number, limit: number | undefined, fitted: FittedLines, allowLarge: boolean,
): string {
  const end = start + shown;
  if (end >= total && start === 0 && !fitted.cutByBudget) return "";
  const nextLimit = limit ? ` limit=${limit}` : "";
  const next = end < total ? `; continua con read_file offset=${end + 1}${nextLimit}` : "";
  const budget = fitted.cutByBudget
    ? `; fermato al limite di ${Math.round(readCharBudget(allowLarge) / 1000)}k caratteri per lettura`
      + (fitted.lineTruncated ? ", riga troncata" : "")
      + (allowLarge ? "" : ", allow_large=true legge piu' testo in una chiamata")
    : "";
  return `\n[righe ${start + 1}-${end} di ${total}${next}${budget}]`;
}
