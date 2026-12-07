import { randomInt } from "node:crypto";
import { IMAGE_REF } from "./attachment-refs.js";

const dark = ["#79c7ff", "#d6a2ff", "#79dfc5", "#ffb983", "#f4a6ce", "#d4df85", "#a6bcff", "#f0ce87"];
const light = ["#125da0", "#7542a2", "#126750", "#944e16", "#963d70", "#596919", "#4054a1", "#806015"];
const order = dark.map((_color, index) => index);
for (let index = order.length - 1; index > 0; index--) {
  const swap = randomInt(index + 1);
  [order[index], order[swap]] = [order[swap]!, order[index]!];
}
const image = new RegExp(`^${IMAGE_REF}$`, "i");

export function attachmentColor(reference: string, mode: "dark" | "light" = "dark"): string | undefined {
  const match = image.exec(reference);
  if (!match) return undefined;
  const index = [...match[1]!].reduce((value, digit) => (value * 10 + Number(digit)) % dark.length, 0);
  const hex = (mode === "light" ? light : dark)[order[index]!]!;
  return `\x1b[38;2;${parseInt(hex.slice(1, 3), 16)};${parseInt(hex.slice(3, 5), 16)};${parseInt(hex.slice(5, 7), 16)}m`;
}
