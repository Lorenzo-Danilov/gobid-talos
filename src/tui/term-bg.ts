import { stdin, stdout } from "node:process";
import type { ThemeMode } from "./theme.js";
import { PROGRAM_STATUS_QUERY, PROGRAM_STATUS_REPLY } from "./program-status.js";

const OSC11_REPLY = /\x1b\]11;rgb:([0-9a-fA-F]+)\/([0-9a-fA-F]+)\/([0-9a-fA-F]+)(?:\x07|\x1b\\)?/;
const DA1_REPLY = /\x1b\[\?[0-9;]*c/;

export function backgroundModeFromRgb(r: string, g: string, b: string): ThemeMode {
  const norm = (h: string): number => parseInt(h.slice(0, 2).padEnd(2, h.slice(0, 1) || "0"), 16) / 255;
  const lum = 0.2126 * norm(r) + 0.7152 * norm(g) + 0.0722 * norm(b);
  return lum > 0.5 ? "light" : "dark";
}

export function parseOsc11(response: string): ThemeMode | null {
  const m = OSC11_REPLY.exec(response);
  if (!m) return null;
  return backgroundModeFromRgb(m[1] ?? "0", m[2] ?? "0", m[3] ?? "0");
}

export interface TerminalReplies {
  readonly mode: ThemeMode | null;
  readonly answered: boolean;
  readonly programStatus?: true;
  readonly rest: string;
}

export function splitTerminalReplies(buffer: string): TerminalReplies {
  const mode = parseOsc11(buffer);
  const answered = DA1_REPLY.test(buffer);
  const rest = buffer.replace(OSC11_REPLY, "").replace(PROGRAM_STATUS_REPLY, "").replace(DA1_REPLY, "");
  return { mode, answered, rest, ...(PROGRAM_STATUS_REPLY.test(buffer) ? { programStatus: true as const } : {}) };
}

export interface TerminalAnswers { readonly mode: ThemeMode | null; readonly programStatus: boolean }

export async function queryBackgroundMode(timeoutMs = 200): Promise<ThemeMode | null> {
  return (await queryTerminal(timeoutMs)).mode;
}

export function queryTerminal(timeoutMs = 200): Promise<TerminalAnswers> {
  if (!stdout.isTTY || !stdin.isTTY || typeof stdin.setRawMode !== "function") {
    return Promise.resolve({ mode: null, programStatus: false });
  }
  return new Promise((resolve) => {
    const wasRaw = stdin.isRaw;
    const wasPaused = stdin.isPaused();
    let buf = "";
    let done = false;

    const finish = (): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      stdin.off("data", onData);
      try {
        stdin.setRawMode(Boolean(wasRaw));
      } catch {
      }
      if (wasPaused) stdin.pause();
      const replies = splitTerminalReplies(buf);
      if (replies.rest) stdin.unshift(Buffer.from(replies.rest, "latin1"));
      resolve({ mode: replies.mode, programStatus: replies.programStatus === true });
    };
    const onData = (chunk: Buffer): void => {
      buf += chunk.toString("latin1");
      if (DA1_REPLY.test(buf)) finish();
    };

    const timer = setTimeout(finish, timeoutMs);
    try {
      stdin.setRawMode(true);
    } catch {
    }
    stdin.resume();
    stdin.on("data", onData);
    stdout.write("\x1b]11;?\x07" + PROGRAM_STATUS_QUERY + "\x1b[c");
  });
}
