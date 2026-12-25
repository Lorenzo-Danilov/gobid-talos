export interface JsonSpan {
  readonly start: number;
  readonly end: number;
  readonly fields: ReadonlyMap<string, JsonSpan>;
  readonly items: readonly JsonSpan[];
}

const NO_FIELDS: ReadonlyMap<string, JsonSpan> = new Map(), NO_ITEMS: readonly JsonSpan[] = [];

function escapedQuote(text: string, quote: number): boolean {
  let slashes = 0;
  while (text[quote - 1 - slashes] === "\\") slashes += 1;
  return slashes % 2 === 1;
}

export function jsonSpans(validJson: string): JsonSpan {
  let at = 0;
  const skipSpace = (): void => { while (at < validJson.length && /\s/.test(validJson[at]!)) at += 1; };
  const skipString = (): string => {
    const start = at;
    do at = validJson.indexOf('"', at + 1); while (escapedQuote(validJson, at));
    at += 1;
    return validJson.slice(start, at);
  };
  const value = (): JsonSpan => {
    skipSpace();
    const start = at, open = validJson[at];
    if (open === '"') skipString();
    else if (open !== "{" && open !== "[") while (at < validJson.length && !/[\s,\]}]/.test(validJson[at]!)) at += 1;
    else {
      const fields = new Map<string, JsonSpan>(), items: JsonSpan[] = [], close = open === "{" ? "}" : "]";
      at += 1;
      for (skipSpace(); validJson[at] !== close; skipSpace()) {
        if (validJson[at] === ",") { at += 1; continue; }
        if (open === "[") { items.push(value()); continue; }
        const name = JSON.parse(skipString()) as string;
        skipSpace(); at += 1;
        fields.set(name, value());
      }
      at += 1;
      return { start, end: at, fields, items };
    }
    return { start, end: at, fields: NO_FIELDS, items: NO_ITEMS };
  };
  return value();
}
