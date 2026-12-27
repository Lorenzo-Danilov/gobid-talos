import { lastPathPart } from "../core/text.js";
import { commandPurposes } from "./command-purpose.js";
import { tr } from "./i18n.js";
import { toolLabel } from "./tool-presentation.js";

const FILE_CALL = /\btools\s*\.\s*(write_file|edit_file|read_file)\s*\(\s*\{\s*path\s*:\s*((?:\$\{[^}]*\}|[^,}\n]){1,240})/g;
const LAST_LITERAL = /(["'`])((?:(?!\1).)*)\1\s*$/;
const BASH_CALL = /\btools\s*\.\s*bash\s*\(\s*\{[^{}]{0,200}?\bcommand\s*:\s*(["'`])((?:\\[\s\S]|(?!\1)[\s\S])*)\1/g;
const UNKNOWN = "talosvalue";
const NAMED_FILES = 2;
const NAMED_COMMANDS = 2;

export interface KnownSteps { readonly files: ReadonlyMap<string, string>; readonly commands: readonly string[]; readonly ran: boolean }

function fileName(expression: string): string {
  const name = lastPathPart(LAST_LITERAL.exec(expression)?.[2] ?? "");
  return /^[\w.@+-]+$/.test(name) ? name : "";
}

function programFiles(code: string): ReadonlyMap<string, readonly string[]> {
  const files = new Map<string, readonly string[]>();
  for (const [, tool = "", path = ""] of code.matchAll(FILE_CALL)) {
    const name = fileName(path), known = files.get(tool) ?? [];
    if (name && !known.includes(name)) files.set(tool, [...known, name]);
  }
  return files;
}

function fileStep(tool: string, names: readonly string[]): string {
  const rest = names.length - NAMED_FILES;
  const told = rest > 0 ? tr("{name} e altri {count}", "{name} and {count} more", { name: names[0]!, count: rest + 1 }) : names.join(tr(" e ", " and "));
  return `${toolLabel(tool)} ${told}`;
}

function shellText(literal: string): string {
  return literal.replace(/\$\{[^}]*\}/g, UNKNOWN).replace(/\\n/g, "\n").replace(/\\([\s\S])/g, "$1");
}

function programPurposes(code: string): readonly string[] {
  const vague = new Set([tr("Esegue un comando", "Run a command"), tr("Legge un file", "Read a file"), tr("Modifica un file", "Change a file")]);
  const purposes = [...code.matchAll(BASH_CALL)].flatMap(match => commandPurposes(shellText(match[2]!)));
  return [...new Set(purposes)].filter(purpose => !vague.has(purpose) && !purpose.includes(UNKNOWN));
}

export function programKnownSteps(code: string, described: boolean): KnownSteps {
  const files = programFiles(code), purposes = described ? [] : programPurposes(code), written = files.get("write_file") ?? [];
  const run = written.length === 1 ? tr("Esegue {name}", "Run {name}", { name: written[0]! }) : "", runs = purposes.includes(run);
  const told = new Set([run, ...[...files.values()].flat().flatMap(name => [tr("Modifica {name}", "Change {name}", { name }), tr("Legge {name}", "Read {name}", { name })])]);
  return {
    files: new Map([...files].map(([tool, list]) => [tool, tool === "write_file" && runs ? tr("Scrive ed esegue {name}", "Writes and runs {name}", { name: list[0]! }) : fileStep(tool, list)])),
    commands: purposes.filter(purpose => !told.has(purpose)).slice(0, NAMED_COMMANDS),
    ran: purposes.length > 0,
  };
}
