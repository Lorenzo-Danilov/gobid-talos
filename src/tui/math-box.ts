import { terminalWidth } from "./terminal-text.js";

export interface MathBox { readonly rows: readonly string[]; readonly base: number }

export const line = (text: string): MathBox => ({ rows: [text], base: 0 });
export const boxWidth = (box: MathBox): number => Math.max(0, ...box.rows.map(terminalWidth));

function pad(text: string, width: number, align: "left" | "center" | "right"): string {
  const free = Math.max(0, width - terminalWidth(text)), left = align === "left" ? 0 : align === "right" ? free : Math.floor(free / 2);
  return " ".repeat(left) + text + " ".repeat(free - left);
}

export function beside(boxes: readonly MathBox[]): MathBox {
  if (boxes.every(box => box.rows.length === 1)) return line(boxes.map(box => box.rows[0]).join(""));
  const base = Math.max(...boxes.map(box => box.base)), below = Math.max(...boxes.map(box => box.rows.length - box.base));
  const widths = boxes.map(boxWidth);
  return { base, rows: Array.from({ length: base + below }, (_, row) =>
    boxes.map((box, index) => pad(box.rows[row - base + box.base] ?? "", widths[index]!, "left")).join("")) };
}

export function above(boxes: readonly MathBox[], main: number): MathBox {
  const width = Math.max(...boxes.map(boxWidth));
  const before = boxes.slice(0, main).reduce((sum, box) => sum + box.rows.length, 0);
  return { rows: boxes.flatMap(box => box.rows.map(row => pad(row, width, "center"))), base: before + boxes[main]!.base };
}

export function stackedFraction(top: MathBox, bottom: MathBox): MathBox {
  return above([top, line("─".repeat(Math.max(boxWidth(top), boxWidth(bottom)) + 2)), bottom], 1);
}

const TALL: Readonly<Record<string, readonly [string, string, string]>> = {
  "(": ["⎛", "⎜", "⎝"], ")": ["⎞", "⎟", "⎠"], "[": ["⎡", "⎢", "⎣"], "]": ["⎤", "⎥", "⎦"], "{": ["⎧", "⎪", "⎩"], "}": ["⎫", "⎪", "⎭"],
  "|": ["│", "│", "│"], "‖": ["║", "║", "║"], "⌊": ["│", "│", "⌊"], "⌋": ["│", "│", "⌋"], "⌈": ["⌈", "│", "│"], "⌉": ["⌉", "│", "│"],
};

function delimiter(mark: string, height: number, base: number): MathBox | undefined {
  if (!mark || height === 1) return { rows: Array.from({ length: height }, () => mark), base };
  const parts = TALL[mark];
  if (!parts) return undefined;
  const middle = mark === "{" ? "⎨" : mark === "}" ? "⎬" : parts[1], centre = Math.floor(height / 2);
  return { base, rows: Array.from({ length: height }, (_, row) => row === 0 ? parts[0] : row === height - 1 ? parts[2] : row === centre ? middle : parts[1]) };
}

export function fenced(open: string, box: MathBox, close: string): MathBox | undefined {
  const left = delimiter(open, box.rows.length, box.base), right = delimiter(close, box.rows.length, box.base);
  return left && right && beside([left, box, right]);
}

export function rooted(index: string, box: MathBox): MathBox {
  const last = box.rows.length - 1, width = boxWidth(box), gap = " ".repeat(terminalWidth(index) + 1);
  return { base: box.base + 1, rows: [gap + "┌" + "─".repeat(width + 1), ...box.rows.map((row, at) => (at === last ? index + "√" : gap) + "│ " + pad(row, width, "left"))] };
}

export function framed(box: MathBox): MathBox {
  const width = boxWidth(box), edge = "─".repeat(width + 2);
  return { base: box.base + 1, rows: [`┌${edge}┐`, ...box.rows.map(row => `│ ${pad(row, width, "left")} │`), `└${edge}┘`] };
}

export function grid(cells: readonly (readonly MathBox[])[], gap: number, align: (column: number) => "left" | "center" | "right"): MathBox {
  const columns = Math.max(...cells.map(row => row.length));
  const widths = Array.from({ length: columns }, (_, column) => Math.max(0, ...cells.map(row => row[column] ? boxWidth(row[column]!) : 0)));
  const rows = cells.flatMap(row => beside(widths.flatMap((width, column) => {
    const box = row[column] ?? line("");
    return [...(column && gap ? [line(" ".repeat(gap))] : []), { base: box.base, rows: box.rows.map(text => pad(text, width, align(column))) }];
  })).rows);
  return { rows, base: Math.floor((rows.length - 1) / 2) };
}
