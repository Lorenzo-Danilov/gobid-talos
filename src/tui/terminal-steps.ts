import { commandPurposes } from "./command-purpose.js";
import { tr } from "./i18n.js";
import { innerCall } from "./readable-tool-presentation.js";
import { oneLine, plainText } from "./terminal-text.js";
import { wordArg } from "./tool-words.js";

export interface TerminalOperation { readonly tool?: string; readonly input?: Readonly<Record<string, unknown>>; readonly output?: string; readonly state?: string }
export interface JoinedOperation<T extends TerminalOperation> { readonly entry: T; readonly terminal: string }

const USES: ReadonlySet<string> = new Set(["terminal_open", "terminal_read", "terminal_write", "terminal_close"]);
const HEAD = /^(?:→\s*)?(\S+) \[(in corso|chiuso)[^\]]*\]/;
const EMPTY_PROMPT = /^\S*(?:[$#>❯›]|[^\d\s]%)$/;
const CLOSED = /^(?:→\s*)?terminale \S+ chiuso/;

const inner = (operation: TerminalOperation) => innerCall({ name: operation.tool ?? "", input: operation.input ?? {} });

export function terminalOf(operation: TerminalOperation | undefined): string {
  if (!operation || operation.state === "error") return "";
  const { name, input } = inner(operation), id = input["id"];
  if (!USES.has(name)) return "";
  return typeof id === "string" ? id.trim() : name === "terminal_open" ? HEAD.exec(operation.output ?? "")?.[1] ?? "" : "";
}

export function opensTerminal(operation: TerminalOperation | undefined, id: string): boolean {
  return !!operation && inner(operation).name === "terminal_open" && terminalOf(operation) === id;
}

export function terminalName(opening: TerminalOperation | undefined): string {
  const { description, command } = opening ? inner(opening).input : {};
  const purpose = typeof description === "string" && description.trim() ? description : typeof command === "string" ? commandPurposes(command)[0] ?? "" : "";
  return `${tr("Terminale", "Terminal")} ${oneLine(plainText(purpose))}`.trim();
}

export function lastScreenRow(output: string): string {
  const [head = "", size = "", ...screen] = output.split("\n");
  return HEAD.exec(head)?.[2] !== "in corso" || /schermo intero/.test(size) ? "" : oneLine(screen.findLast(row => row.trim() && !EMPTY_PROMPT.test(row.trim())) ?? "").trim();
}

export function terminalStep(steps: readonly TerminalOperation[]): string {
  const output = steps.at(-1)?.output ?? "";
  if (CLOSED.test(output) || HEAD.exec(output)?.[2] === "chiuso") return tr("chiuso", "closed");
  const typing = steps.findLast(step => inner(step).name === "terminal_write"), text = typing ? wordArg("terminal_write", inner(typing).input) : "";
  return lastScreenRow(output) || (text ? tr("scritto {text}", "typed {text}", { text }) : "");
}

export function joinTerminals<T extends TerminalOperation>(entries: readonly T[]): readonly JoinedOperation<T>[] {
  const placed = entries.map(entry => ({ entry, terminal: terminalOf(entry) }));
  return placed.filter(({ terminal }, index) => !terminal || terminal !== placed[index + 1]?.terminal);
}
