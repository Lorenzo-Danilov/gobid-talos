import { withKeys } from "./key-bindings.js";
import type { Session } from "../core/session.js";
import { backgroundManager, type BackgroundManager } from "../core/background.js";
import { runUserShell, SILENT_SHELL_TIMEOUT_MS, shellOutcome, type ShellInput, type UserShellResult } from "../core/user-shell.js";
import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";
import { fitLine, plainText, terminalWidth } from "./terminal-text.js";


const bash = (theme: TuiTheme, s: string): string => theme.bashMode?.(s) ?? theme.yellow(s);

export function shellPromptText(theme: TuiTheme): string {
  return bash(theme, "! ");
}

export function shellModeHint(theme: TuiTheme, silent = false): string {
  if (silent) return bash(theme, tr("  !! solo per te · Invio esegue senza mandare il risultato al modello", "  !! just for you · Enter runs it without sending the result to the model"));
  return bash(theme, tr("  ! modalità shell · Invio esegue nella cartella della sessione · Tab completa", "  ! shell mode · Enter runs in the session folder · Tab completes"));
}

const MAX_VISIBLE_LINES = 200;

export interface ShellControl {
  write(text: string): void;
  setStatus(label: string | null): void;
  logLength?(): number;
  setLogLine?(index: number, text: string): void;
}

export type ShellRowState = "running" | "success" | "failure";
const GLYPH: Readonly<Record<ShellRowState, string>> = { running: "◇", success: "●", failure: "×" };
const PLAIN_OPERATION: Readonly<Record<ShellRowState, string>> = { running: "◇", success: "✓", failure: "×" };
const PLAIN_COMMAND: Readonly<Record<ShellRowState, string>> = { running: "◇", success: "▸", failure: "×" };
function stateColor(state: ShellRowState, theme: TuiTheme): (s: string) => string {
  return state === "running" ? theme.yellow : state === "success" ? theme.green : theme.red;
}
function splitLabel(label: string): { readonly name: string; readonly arg: string } {
  const text = plainText(label).replace(/[\r\n]+/g, " ").trimStart();
  const phrase = /^(\S+(?: \S+)*?)(?: {2}(.*)|( · .*))$/.exec(text);
  if (phrase && / /.test(phrase[1]!)) return { name: phrase[1]!, arg: (phrase[2] ?? phrase[3] ?? "").trim().replace(/^·\s+/, "· ") };
  const space = text.indexOf(" ");
  return space < 0 ? { name: text, arg: "" } : { name: text.slice(0, space), arg: text.slice(space + 1) };
}
const FILE_EXTENSION = /\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|py|sh|txt|html|css|yml|yaml|toml|lock|log|png|jpg|svg)$/;
const IDENTIFIER = /(?<![\w./-])(?:(?:shell|bg)\d+|[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)(?![\w./-])/g;
function paintArg(arg: string, theme: TuiTheme, old: boolean): string {
  const base = (text: string): string => text ? (old ? theme.dim : theme.muted)(text) : "";
  let out = "", cursor = 0;
  for (const match of arg.matchAll(IDENTIFIER)) {
    if (FILE_EXTENSION.test(match[0])) continue;
    out += base(arg.slice(cursor, match.index)) + (old ? base(match[0]) : theme.accent(match[0]));
    cursor = match.index + match[0].length;
  }
  return out + base(arg.slice(cursor));
}
function stateRow(label: string, state: ShellRowState, width: number, theme: TuiTheme, old: boolean, trailing: string): string {
  const { name, arg } = splitLabel(label);
  const trail = trailing ? terminalWidth(plainText(trailing)) + 1 : 0;
  const room = Math.max(1, width - 3 - trail);
  if (theme.bold("x") === "x") return fitLine(PLAIN_OPERATION[state] + " " + [name, arg].filter(Boolean).join(" "), room + 2) + (trailing ? " " + plainText(trailing) : "");
  const nameText = fitLine(name, room), argText = arg && terminalWidth(nameText) + 1 < room ? fitLine(arg, room - terminalWidth(nameText) - 1) : "";
  const glyph = old && state !== "running" ? theme.dim(GLYPH[state]) : stateColor(state, theme)(GLYPH[state]);
  return glyph + "  " + (old ? theme.muted(nameText) : theme.bold(nameText)) + (argText ? " " + paintArg(argText, theme, old) : "")
    + (trailing ? " " + trailing : "");
}

export function shellCommandRow(prefix: string, command: string, state: ShellRowState, width: number, theme: TuiTheme): string {
  return commandRow(prefix + " " + command, state, width, theme);
}
const BOLD_ON = "\x1b[1m";
export function ageCommandRow(row: string): string {
  return row.split(BOLD_ON).join("");
}
export function operationRow(label: string, state: ShellRowState, width: number, theme: TuiTheme, old = false, trailing = ""): string {
  return stateRow(label, state, width, theme, old, trailing);
}
export function commandRow(label: string, state: ShellRowState, width: number, theme: TuiTheme, old = false): string {
  if (theme.bold("x") === "x") return " " + fitLine(" " + PLAIN_COMMAND[state] + " " + plainText(label).replace(/[\r\n]+/g, " "), Math.max(1, width));
  return " " + stateRow(label, state, width, theme, old, "");
}

export async function runShellLine(input: {
  readonly shell: ShellInput;
  readonly ctl: ShellControl;
  readonly theme: TuiTheme;
  readonly columns: () => number;
  readonly session: Session;
  readonly config: { readonly cwd: string; readonly sessionDir?: string; readonly roomStoreId?: string };
  readonly env?: NodeJS.ProcessEnv;
  readonly signal: AbortSignal;
  readonly manager?: BackgroundManager;
}): Promise<UserShellResult | null> {
  const { shell, ctl, theme } = input, mark = shell.silent ? "!!" : shell.prefix;
  const rowWidth = () => Math.max(8, input.columns() - 2);
  ctl.write("\n");
  const row = ctl.logLength ? ctl.logLength() : -1;
  ctl.write(shellCommandRow(mark, shell.command, "running", rowWidth(), theme) + "\n");
  let pending = "";
  let shown = 0;
  let hidden = 0;
  const emitLines = (lines: readonly string[]): void => {
    const width = Math.max(8, input.columns() - 1);
    const visible: string[] = [];
    for (const line of lines) {
      if (shown >= MAX_VISIBLE_LINES) { hidden++; continue; }
      visible.push(fitLine(theme.dim("  │ ") + plainText(line), width));
      shown++;
    }
    if (visible.length) ctl.write(visible.join("\n"));
  };
  ctl.setStatus(shell.silent ? tr("Comando shell in esecuzione · Esc o Ctrl+C interrompe", "Shell command running · Esc or Ctrl+C to stop") : withKeys(tr("Comando shell in esecuzione · Ctrl+B in background · Esc o Ctrl+C interrompe", "Shell command running · Ctrl+B to background · Esc or Ctrl+C to stop")));
  let result: UserShellResult;
  try {
    result = await runUserShell({
      command: shell.command,
      cwd: input.config.cwd,
      signal: input.signal,
      ...(input.env ? { env: input.env } : {}),
      ...(shell.silent ? { timeoutMs: SILENT_SHELL_TIMEOUT_MS } : { track: { manager: input.manager ?? backgroundManager, sessionId: input.session.id } }),
      onOutput: (chunk) => {
        const parts = (pending + chunk.replace(/\r\n/g, "\n")).split("\n");
        pending = parts.pop() ?? "";
        emitLines(parts);
      },
    });
  } catch (error) {
    if (row >= 0) ctl.setLogLine?.(row, shellCommandRow(mark, shell.command, "failure", rowWidth(), theme));
    throw error;
  } finally {
    ctl.setStatus(null);
  }
  if (result.backgrounded) {
    if (pending) emitLines([pending]);
    ctl.write(theme.dim("  " + tr("⤓ in background [{id}] · /bg per vederlo o fermarlo", "⤓ in background [{id}] · /bg to view or stop it", { id: result.backgrounded })));
    return result;
  }
  if (row >= 0) ctl.setLogLine?.(row, shellCommandRow(mark, shell.command, shellOutcome(result) ? "failure" : "success", rowWidth(), theme));
  if (pending) emitLines([pending]);
  if (hidden) ctl.write(theme.dim("  " + (shell.silent ? tr("… altre {count} righe non mostrate", "… {count} more lines not shown", { count: hidden }) : tr("… altre {count} righe (salvate nella sessione)", "… {count} more lines (saved in the session)", { count: hidden }))));
  if (!shown && !hidden && !shellOutcome(result)) ctl.write(theme.dim("  " + tr("(nessun output)", "(no output)")));
  const outcome = shellOutcome(result);
  if (outcome) ctl.write(theme.red(`  ${outcome}`));
  return result;
}
