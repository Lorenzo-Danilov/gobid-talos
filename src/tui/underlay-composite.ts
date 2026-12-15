import { terminalWidth } from "./terminal-text.js";

export interface UnderlayCell { readonly sgr: string; readonly ch: string }
export type UnderlayRow = readonly (UnderlayCell | undefined)[];
type Token = { kind: "sgr"; text: string; params: readonly number[] } | { kind: "escape"; text: string } | { kind: "char"; text: string; width: number };

function* ansiTokens(line: string): Generator<Token> {
  let index = 0;
  while (index < line.length) {
    if (line[index] === "\x1b") {
      const csi = /^\x1b\[([0-9;:?]*)([@-~])/.exec(line.slice(index, index + 64));
      if (csi) {
        index += csi[0].length;
        if (csi[2] === "m" && !csi[1]!.includes("?")) yield { kind: "sgr", text: csi[0], params: csi[1] ? csi[1].split(/[;:]/).map(Number) : [0] };
        else yield { kind: "escape", text: csi[0] };
        continue;
      }
      const osc = /^\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/.exec(line.slice(index));
      if (osc) { index += osc[0].length; yield { kind: "escape", text: osc[0] }; continue; }
      index += 1; yield { kind: "escape", text: "\x1b" }; continue;
    }
    const point = line.codePointAt(index)!, text = String.fromCodePoint(point);
    index += text.length;
    yield { kind: "char", text, width: terminalWidth(text) };
  }
}

class SgrState {
  text = ""; background = false;
  apply(token: { text: string; params: readonly number[] }): void {
    for (let index = 0; index < token.params.length; index++) {
      const code = token.params[index]!;
      if (code === 0) { this.text = ""; this.background = false; }
      else if (code === 49) this.background = false;
      else if (code >= 40 && code <= 47 || code >= 100 && code <= 107) this.background = true;
      else if (code === 48) { this.background = true; index += token.params[index + 1] === 2 ? 4 : 2; }
      else if (code === 38) index += token.params[index + 1] === 2 ? 4 : 2;
    }
    this.text = token.params[0] === 0 ? (token.params.length === 1 ? "" : token.text) : this.text + token.text;
  }
}

export function underlayRow(line: string, width: number): UnderlayRow {
  const cells: (UnderlayCell | undefined)[] = Array.from({ length: Math.max(0, width) }, () => undefined);
  const state = new SgrState();
  let column = 0;
  for (const token of ansiTokens(line)) {
    if (token.kind === "sgr") { state.apply(token); continue; }
    if (token.kind === "escape") continue;
    if (column >= width) break;
    if (token.width === 1 && (token.text !== " " || state.background)) cells[column] = { sgr: state.text, ch: token.text };
    column += Math.max(0, token.width);
  }
  return cells;
}

export function stackUnderlays(layers: readonly (readonly UnderlayRow[])[], rows: number): UnderlayRow[] {
  return Array.from({ length: rows }, (_, row) => {
    const width = Math.max(0, ...layers.map(layer => layer[row]?.length ?? 0));
    return Array.from({ length: width }, (_, column) => layers.map(layer => layer[row]?.[column]).find(cell => cell !== undefined));
  });
}

export function composeUnderlay(line: string, cells: UnderlayRow | undefined): string {
  if (!cells?.some(cell => cell !== undefined)) return line;
  const state = new SgrState();
  let column = 0, out = "";
  for (const token of ansiTokens(line)) {
    if (token.kind !== "char") { if (token.kind === "sgr") state.apply(token); out += token.text; continue; }
    const cell = token.text === " " && !state.background ? cells[column] : undefined;
    out += cell ? cell.sgr + cell.ch + "\x1b[0m" + state.text : token.text;
    column += Math.max(0, token.width);
  }
  for (; column < cells.length; column++) { const cell = cells[column]; out += cell ? cell.sgr + cell.ch + "\x1b[0m" + state.text : " "; }
  return out;
}
