import { tr } from "./i18n.js";

const MORE_LINES = /^\s*▸\s+(?:altre \d+ righe|un'altra riga|\d+ more lines?|\d+ líneas? más|\d+ weitere Zeilen?)\s*$/;

export const isMoreLinesLabel = (text: string): boolean => MORE_LINES.test(text);
export const showDetailsLabel = (label = ""): string => "▸ " + (label || tr("dettagli", "details"));
export const moreLinesLabel = (count: number): string => showDetailsLabel(count === 1 ? tr("un'altra riga", "1 more line") : tr("altre {count} righe", "{count} more lines", { count }));
export const hideDetailsLabel = (): string => "▾ " + tr("chiudi", "collapse");
