import { readdirSync } from "node:fs";
import { CODE_SEARCH_IGNORE } from "../tools/code-search.js";

const MAX_ENTRIES = 200;

export function folderListing(folder: string, label: string): string | undefined {
  let entries;
  try { entries = readdirSync(folder, { withFileTypes: true }); } catch { return undefined; }
  const shown = entries.filter(entry => !(entry.isDirectory() && CODE_SEARCH_IGNORE.has(entry.name)) && !/[\x00-\x1f\x7f<>]/.test(entry.name))
    .sort((left, right) => Number(right.isDirectory()) - Number(left.isDirectory()) || left.name.localeCompare(right.name));
  const rows = shown.slice(0, MAX_ENTRIES).map(entry => entry.name + (entry.isDirectory() ? "/" : ""));
  const more = shown.length > MAX_ENTRIES ? ` note="altri ${shown.length - MAX_ENTRIES} elementi: usa list_dir"` : "";
  return `<directory path="${label.replace(/[<>"\x00-\x1f]/g, "?")}"${more}>\n${rows.join("\n")}\n</directory>`;
}
