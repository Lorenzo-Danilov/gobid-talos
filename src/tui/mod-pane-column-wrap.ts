import type { ModUiChild } from "../plugins/mod-ui-tree.js";
import type { ModPaneBody } from "./mod-pane-render.js";
import { columnSizes, intrinsicWidth } from "./mod-pane-flex.js";
import { fitLine, padLine, terminalWidth } from "./terminal-text.js";

export function columnWrap(children: readonly ModUiChild[], width: number, height: number,
  gap: number, columnGap: number, reverse: boolean, wrapReverse: boolean,
  render: (child: ModUiChild, index: number, columns: number) => ModPaneBody): ModPaneBody {
  const groups: { index: number; body: ModPaneBody }[][] = [[]];
  let used = 0;
  children.forEach((child, index) => {
    const columns = Math.min(width, intrinsicWidth(child));
    const body = render(child, index, Math.max(1, columns));
    if (height && used && used + gap + body.lines.length > height) { groups.push([]); used = 0; }
    groups.at(-1)!.push({ index, body }); used += (used ? gap : 0) + body.lines.length;
  });
  if (wrapReverse) groups.reverse();
  const result: { x: number; width: number; lines: string[]; controls: ModPaneBody["controls"] }[] = [];
  let x = 0;
  for (const group of groups) {
    const sizes = columnSizes(group.map(part => part.body), group.map(part => children[part.index]!), height, gap);
    const parts = group.map((part, index) => ({ ...part, size: sizes[index]! }));
    if (reverse) parts.reverse();
    const columns = Math.max(1, ...parts.flatMap(part => part.body.lines.map(terminalWidth)));
    const lines: string[] = [], controls: ModPaneBody["controls"][number][] = [];
    let y = reverse ? Math.max(0, height - sizes.reduce((a, b) => a + b, 0) - gap * Math.max(0, parts.length - 1)) : 0;
    for (const part of parts) {
      while (lines.length < y) lines.push("");
      lines.push(...Array.from({ length: part.size }, (_, row) => part.body.lines[row] ?? ""));
      controls.push(...part.body.controls.filter(control => control.y < part.size).map(control => ({ ...control, y: control.y + y, height: Math.min(control.height, part.size - control.y) })));
      y += part.size + gap;
    }
    result.push({ x, width: columns, lines, controls }); x += columns + columnGap;
  }
  const rows = Math.max(height, ...result.map(part => part.lines.length));
  return {
    lines: Array.from({ length: rows }, (_, row) => fitLine(result.map(part => padLine(part.lines[row] ?? "", part.width)).join(" ".repeat(columnGap)), width)),
    controls: result.flatMap(part => part.controls.map(control => ({ ...control, x: control.x + part.x }))).filter(control => control.x < width),
  };
}
