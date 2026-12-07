import { IMAGE_REF, TEXT_REF } from "./attachment-refs.js";

export function createAttachmentHighlighter(
  source: string,
  paint: ((text: string, reference?: string) => string) | undefined,
): (row: string, offset?: number) => string {
  if (!paint) return row => row;
  const refs = new RegExp(`${IMAGE_REF}|${TEXT_REF}`, "gi");
  const spans = [...source.matchAll(refs)].map(match => ({ start: match.index, end: match.index + match[0].length, reference: match[0] }));
  return (row, offset = 0) => {
    let cursor = 0;
    let output = "";
    for (const span of spans) {
      const start = Math.max(0, span.start - offset);
      const end = Math.min(row.length, span.end - offset);
      if (start >= row.length) break;
      if (end <= start) continue;
      output += row.slice(cursor, start) + paint(row.slice(start, end), span.reference);
      cursor = end;
    }
    return output + row.slice(cursor);
  };
}
