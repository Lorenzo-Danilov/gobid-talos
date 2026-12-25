import { HELP_COLUMN, HELP_SECTIONS, type HelpLanguage } from "./cli-help.js";

export type ValueKind = "none" | "folder" | "file" | "other" | "optional";
export interface CompletionOption { readonly names: readonly string[]; readonly value: ValueKind; readonly about: string }
export interface CompletionStep { readonly path: string; readonly words: readonly (readonly [name: string, about: string])[]; readonly value: ValueKind }
export interface CompletionSpec { readonly options: readonly CompletionOption[]; readonly steps: readonly CompletionStep[] }

const ENGLISH = HELP_COLUMN.en;
const OPTION = /^\s*(?:(-[A-Za-z]), )?(--[a-z][a-z-]*)(?: (<|\[)([^>\]]+)[>\]])?$/;
const WORDS = /^[a-z][a-z-]*(?:\|[a-z][a-z-]*)*$/;

function kindOf(open: string | undefined, name = ""): ValueKind {
  if (!open) return "none";
  return open === "[" ? "optional" : name === "folder" || name === "file" ? name : "other";
}

export function completionSpec(language: HelpLanguage = "en"): CompletionSpec {
  const column = HELP_COLUMN[language], options: CompletionOption[] = [], steps = new Map<string, { words: Map<string, string>; value: ValueKind }>();
  const stepAt = (path: string) => { const step = steps.get(path) ?? { words: new Map<string, string>(), value: "none" as ValueKind }; steps.set(path, step); return step; };
  for (const [left, words] of HELP_SECTIONS.flatMap(section => section.rows)) {
    const written = typeof left === "string" ? left : left[ENGLISH], about = words[column].replace(/ \*$/, ""), option = OPTION.exec(written);
    if (option) { options.push({ names: [option[1], option[2]!].filter(name => name !== undefined), value: kindOf(option[3], option[4]), about }); continue; }
    const [program, ...parts] = written.split(" ");
    if (program !== "talos" || !WORDS.test(parts[0] ?? "")) continue;
    let paths = [""];
    for (const part of parts) {
      const flag = /^\[(--[a-z-]+)\]$/.exec(part)?.[1], value = /^([<[])([^>\]]+)[>\]]$/.exec(part);
      if (flag) for (const path of paths) stepAt(path).words.set(flag, "");
      else if (value) for (const path of paths) stepAt(path).value = kindOf("<", value[2]);
      else {
        const names = part.split("|"), last = part === parts.findLast(candidate => WORDS.test(candidate));
        for (const path of paths) for (const name of names) { const known = stepAt(path).words; if (last || !known.has(name)) known.set(name, last ? about : ""); }
        paths = paths.flatMap(path => names.map(name => `${path} ${name}`.trim()));
      }
    }
  }
  return { options, steps: [...steps].map(([path, { words, value }]) => ({ path, words: [...words], value })) };
}
