import { overSsh, throughTmux } from "../notifications/terminal.js";

const MAX_ENCODED = 100_000;

export interface ClipboardTerminal { readonly isTTY?: boolean; write(text: string): unknown }

export function clipboardSequence(text: string, env: NodeJS.ProcessEnv): string | undefined {
  const encoded = Buffer.from(text, "utf8").toString("base64");
  if (!encoded || encoded.length > MAX_ENCODED || env["TERM"] === "dumb" || env["STY"]) return undefined;
  const sequence = "\x1b]52;c;" + encoded + "\x07";
  return env["TMUX"] ? sequence + throughTmux(sequence) : sequence;
}

export function copyThroughTerminal(text: string, env: NodeJS.ProcessEnv, terminal: ClipboardTerminal): boolean {
  const sequence = terminal.isTTY ? clipboardSequence(text, env) : undefined;
  if (!sequence) return false;
  terminal.write(sequence);
  return true;
}

export const clipboardIsRemote = (env: NodeJS.ProcessEnv): boolean => overSsh(env) && !env["STY"] && env["TERM"] !== "dumb";
