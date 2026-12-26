const CONTEXT = 2;
const MAX_LINES = 60;
const MAX_LINE = 200;

export interface EditStep { readonly before: string; readonly after: string }

interface Hunk { readonly oldStart: number; readonly newStart: number; readonly removed: number; readonly added: number; readonly rows: readonly string[] }

export function editDiff(steps: readonly EditStep[]): string {
  const hunks = steps.reduce<readonly Hunk[]>((earlier, step) => {
    const hunk = changedLines(step);
    if (!hunk) return earlier;
    const shift = hunk.added - hunk.removed;
    return [...earlier.map(item => item.newStart > hunk.oldStart ? { ...item, newStart: item.newStart + shift } : item), hunk];
  }, []);
  const rows = hunks.flatMap(hunk => [`@@ -${hunk.oldStart},${hunk.removed} +${hunk.newStart},${hunk.added} @@`, ...hunk.rows]);
  if (rows.length <= MAX_LINES) return rows.join("\n");
  return [...rows.slice(0, MAX_LINES), `[altre ${rows.length - MAX_LINES} righe di diff non mostrate]`].join("\n");
}

function changedLines({ before, after }: EditStep): Hunk | undefined {
  if (before === after) return undefined;
  const old = lines(before), next = lines(after), shared = Math.min(old.length, next.length);
  let start = 0;
  while (start < shared && old[start] === next[start]) start += 1;
  let end = 0;
  while (end < shared - start && old[old.length - 1 - end] === next[next.length - 1 - end]) end += 1;
  const from = Math.max(0, start - CONTEXT), tail = Math.min(CONTEXT, end);
  const removed = old.slice(start, old.length - end), added = next.slice(start, next.length - end);
  const lead = old.slice(from, start), trail = old.slice(old.length - end, old.length - end + tail);
  const kept = lead.length + trail.length;
  return { oldStart: from + 1, newStart: from + 1, removed: kept + removed.length, added: kept + added.length,
    rows: [...lead.map(row(" ")), ...removed.map(row("-")), ...added.map(row("+")), ...trail.map(row(" "))] };
}

function lines(text: string): readonly string[] {
  return text === "" ? [] : text.replace(/\n$/, "").split("\n");
}

function row(mark: string): (line: string) => string {
  return line => {
    const clean = line.replace(/\r$/, "");
    return mark + (clean.length > MAX_LINE ? clean.slice(0, MAX_LINE) + "…" : clean);
  };
}
