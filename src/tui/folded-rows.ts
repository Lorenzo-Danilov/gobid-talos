export interface FoldTarget {
  write(text: string): void;
  logLength(): number;
  fold?(start: number, end: number, summary: string): number;
}

export function writeFolded(target: FoldTarget, visible: readonly string[], hidden: readonly string[], more: string): void {
  target.write(visible.join("\n") + "\n");
  if (!hidden.length) return;
  const start = target.logLength();
  if (!target.fold) { target.write(more + "\n"); return; }
  target.write(hidden.join("\n") + "\n");
  target.fold(start, target.logLength(), more);
}
