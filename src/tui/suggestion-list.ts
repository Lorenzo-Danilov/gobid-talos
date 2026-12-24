import { fitLine, terminalWidth, wrapText } from "./terminal-text.js";

export interface SuggestionRow { readonly index: number; readonly text: string; readonly active: boolean }

export function suggestionRows(choices: readonly { readonly name: string; readonly description: string }[], selected: number, columns: number, height: number): readonly SuggestionRow[] {
  const width = Math.max(1, columns - 3);
  const longest = Math.max(...choices.map(choice => terminalWidth(choice.name) + 2));
  const nameWidth = Math.min(Math.max(10, Math.floor(columns * 0.45)), Math.max(10, longest));
  const blocks = choices.map((choice, index) => {
    const active = index === selected, name = fitLine((active ? "› " : "  ") + choice.name, nameWidth);
    const room = Math.max(1, columns - nameWidth - 5);
    const details = active ? wrapText(choice.description, room, true) : [fitLine(choice.description, room)];
    return (details.length ? details : [""]).map((detail, part) => {
      const label = part ? " ".repeat(nameWidth) : name + " ".repeat(Math.max(0, nameWidth - terminalWidth(name)));
      return { index, active, text: fitLine(label + "  " + detail, width) };
    });
  });
  let first = selected, last = selected, used = blocks[selected]?.length ?? 0;
  while (used < height) {
    const above = blocks[first - 1], below = blocks[last + 1];
    const upward = above && (!below || selected - first < Math.floor((height - 1) / 2));
    const block = upward ? above : below;
    if (!block || used + block.length > height) break;
    if (upward) first--; else last++;
    used += block.length;
  }
  return blocks.slice(first, last + 1).flat().slice(0, height);
}
