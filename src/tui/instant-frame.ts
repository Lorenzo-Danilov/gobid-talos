import { baseName } from "../core/text.js";
import { screenReaderWanted } from "./screen-reader-env.js";
const ALT_ON = "\x1b[?1049h";
const ALT_OFF = "\x1b[?1049l";
const PASTE_ON = "\x1b[?2004h";
const PASTE_OFF = "\x1b[?2004l";
const CTRL_C = 3;
export const TITLE_SAVE = "\x1b[22;0t";
export const TITLE_RESTORE = "\x1b]0;\x07\x1b[23;0t";
export const STARTUP_TITLE = "Talos";

let titleSaved = false;

export function instantTitleSaved(): boolean { return titleSaved; }

export function terminalTitleAllowed(env: NodeJS.ProcessEnv): boolean {
  return !/^(0|false|no|off)$/i.test((env["TALOS_TERMINAL_TITLE"] ?? "").trim());
}

type DataListener = (chunk: Buffer) => void;
type WriteFunction = (chunk: string | Uint8Array, ...rest: never[]) => boolean;

export interface InstantFrameInput {
  readonly isTTY?: boolean;
  setRawMode?: (mode: boolean) => unknown;
  resume(): unknown;
  pause(): unknown;
  on(event: "data", listener: DataListener): unknown;
  off(event: "data", listener: DataListener): unknown;
  listenerCount(event: "data"): number;
  unshift(chunk: Buffer): void;
}

export interface InstantFrameOutput {
  readonly isTTY?: boolean;
  readonly columns?: number;
  readonly rows?: number;
  write: WriteFunction;
}

export interface InstantFrameOptions {
  readonly argv?: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
  readonly cwd?: string;
  readonly stdin?: InstantFrameInput;
  readonly stdout?: InstantFrameOutput;
  readonly stderr?: InstantFrameOutput;
  readonly exit?: (code: number) => void;
  readonly onExit?: (listener: () => void) => void;
}

interface ActiveFrame {
  readonly release: (keepScreen: boolean) => void;
}

let active: ActiveFrame | undefined;

export function instantFrameEnabled(argv: readonly string[], env: NodeJS.ProcessEnv, stdin: InstantFrameInput, stdout: InstantFrameOutput): boolean {
  return argv.length === 0
    && Boolean(stdin.isTTY && stdout.isTTY)
    && typeof stdin.setRawMode === "function"
    && env["TALOS_INSTANT_FRAME"] !== "0"
    && env["TALOS_CLASSIC_INPUT"] !== "1"
    && env["TERM"] !== "dumb"
    && !screenReaderWanted(env);
}

function skipEscape(text: string, index: number): number {
  const kind = text[index + 1];
  if (kind === "[") {
    let cursor = index + 2;
    while (cursor < text.length && !(text[cursor]! >= "@" && text[cursor]! <= "~")) cursor++;
    return cursor;
  }
  if (kind === "]") {
    let cursor = index + 2;
    while (cursor < text.length && text[cursor] !== "\x07" && !(text[cursor] === "\x1b" && text[cursor + 1] === "\\")) cursor++;
    return text[cursor] === "\x1b" ? cursor + 1 : cursor;
  }
  return index + 1;
}

export function echoTyped(previous: string, chunk: string): string {
  let typed = previous;
  for (let index = 0; index < chunk.length; index++) {
    const char = chunk[index]!;
    if (char === "\x1b") index = skipEscape(chunk, index);
    else if (char === "\x7f" || char === "\b") typed = Array.from(typed).slice(0, -1).join("");
    else if (char >= " ") typed += char;
  }
  return typed;
}

export function instantPromptLine(rows: number, columns: number, typed: string): string {
  const row = Math.max(2, rows - 1);
  const visible = Array.from(typed).slice(-Math.max(1, columns - 3)).join("");
  return `\x1b[${row};1H\x1b[2K\u203a ${visible}`;
}

export function instantFrameScreen(cwd: string, rows: number, columns: number, typed = ""): string {
  const title = Array.from(`  GOBIDGROUP TALOS \u00b7 ${baseName(cwd)}`).slice(0, Math.max(1, columns)).join("");
  return `${ALT_ON}${PASTE_ON}\x1b[2J\x1b[H${title}${instantPromptLine(rows, columns, typed)}`;
}

export function paintInstantFrame(options: InstantFrameOptions = {}): boolean {
  const stdin = options.stdin ?? (process.stdin as unknown as InstantFrameInput);
  const stdout = options.stdout ?? (process.stdout as unknown as InstantFrameOutput);
  const stderr = options.stderr ?? (process.stderr as unknown as InstantFrameOutput);
  const argv = options.argv ?? process.argv.slice(2);
  const env = options.env ?? process.env;
  if (active || !instantFrameEnabled(argv, env, stdin, stdout)) return false;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const onExit = options.onExit ?? ((listener: () => void) => { process.once("exit", listener); });
  const rows = stdout.rows || 24;
  const columns = stdout.columns || 80;
  const write = stdout.write;
  const writeError = stderr.write;
  const chunks: Buffer[] = [];
  const decoder = new TextDecoder();
  let typed = "";
  const onData: DataListener = (chunk) => {
    if (chunk.includes(CTRL_C)) {
      handle.release(false);
      exit(130);
      return;
    }
    chunks.push(chunk);
    const next = echoTyped(typed, decoder.decode(chunk, { stream: true }));
    if (next === typed) return;
    typed = next;
    write.call(stdout, instantPromptLine(rows, columns, typed));
  };
  const handle: ActiveFrame = {
    release: (keepScreen) => {
      if (active !== handle) return;
      active = undefined;
      stdout.write = write;
      stderr.write = writeError;
      stdin.off("data", onData);
      if (stdin.listenerCount("data") === 0) stdin.pause();
      if (chunks.length) stdin.unshift(Buffer.concat(chunks));
      if (keepScreen) return;
      try { stdin.setRawMode?.(false); } catch { }
      const title = titleSaved ? TITLE_RESTORE : "";
      titleSaved = false;
      write.call(stdout, title + PASTE_OFF + ALT_OFF);
    },
  };
  try {
    stdin.setRawMode!(true);
  } catch {
    return false;
  }
  active = handle;
  stdin.on("data", onData);
  stdin.resume();
  titleSaved = terminalTitleAllowed(env);
  const title = titleSaved ? `${TITLE_SAVE}\x1b]0;${STARTUP_TITLE}\x07` : "";
  write.call(stdout, title + instantFrameScreen(options.cwd ?? process.cwd(), rows, columns));
  const releaseBefore = (original: WriteFunction, target: InstantFrameOutput): WriteFunction =>
    (chunk, ...rest) => {
      handle.release(false);
      return original.call(target, chunk, ...rest);
    };
  stdout.write = releaseBefore(write, stdout);
  stderr.write = releaseBefore(writeError, stderr);
  onExit(() => handle.release(false));
  return true;
}

export function takeInstantFrame(): boolean {
  const current = active;
  if (!current) return false;
  current.release(true);
  return true;
}

export function leaveInstantFrame(): void { active?.release(false); }
