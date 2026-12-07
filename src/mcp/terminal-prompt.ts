import { stdin, stderr } from "node:process";
import { sshAskpass, type AskpassBridge, type McpInteraction } from "./ssh-auth.js";

export type TerminalPrompt = (label: string, secret: boolean, signal: AbortSignal) => Promise<string | null>;

let handler: TerminalPrompt | undefined;
let queue: Promise<unknown> = Promise.resolve();

export function setTerminalPromptHandler(next: TerminalPrompt): () => void {
  const previous = handler;
  handler = next;
  return () => { if (handler === next) handler = previous; };
}

export const terminalInteraction: McpInteraction = {
  prompt: (label, secret, signal) => {
    const run = queue.catch(() => {}).then(() => signal.aborted ? null : (handler ?? consolePrompt)(label, secret, signal));
    queue = run;
    return run;
  },
};

let shared: AskpassBridge | undefined, starting: Promise<AskpassBridge | undefined> | undefined;
export function prepareTerminalAskpass(): Promise<AskpassBridge | undefined> {
  if (process.platform === "win32") return Promise.resolve(undefined);
  return starting ??= sshAskpass(terminalInteraction).then(bridge => {
    shared = bridge; process.once("exit", () => bridge.close()); return bridge;
  }, () => undefined);
}
export function terminalAskpass(): AskpassBridge | undefined { return shared; }
export function terminalAskpassEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (!shared || base["SSH_ASKPASS"] || base["GIT_ASKPASS"]) return {};
  const { DISPLAY: _display, ...env } = shared.env;
  return env;
}

export function interactiveTerminalEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (!shared || env["TALOS_SSH_SOCKET"] !== shared.env["TALOS_SSH_SOCKET"]) return env;
  const copy = { ...env };
  for (const key of Object.keys(shared.env)) if (key !== "DISPLAY" && copy[key] === shared.env[key]) delete copy[key];
  return copy;
}

export async function installTerminalAskpass(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (process.platform === "win32" || env["TALOS_ASKPASS"] === "0" || env["SSH_ASKPASS"] || env["GIT_ASKPASS"]) return;
  if (await prepareTerminalAskpass()) Object.assign(env, terminalAskpassEnv(env));
}

const ESCAPE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|O.|[^[O])?/g;

export function consolePrompt(label: string, secret: boolean, signal: AbortSignal): Promise<string | null> {
  if (!stdin.isTTY || !stderr.isTTY || typeof stdin.setRawMode !== "function" || signal.aborted) return Promise.resolve(null);
  return new Promise(resolve => {
    const wasRaw = stdin.isRaw;
    let value = "", settled = false;
    const finish = (result: string | null) => {
      if (settled) return; settled = true;
      stdin.off("data", onData); signal.removeEventListener("abort", onAbort);
      try { stdin.setRawMode(wasRaw); } catch {}
      stdin.pause(); stderr.write("\r\n"); resolve(result);
    };
    const onAbort = () => finish(null);
    const onData = (chunk: Buffer) => {
      for (const ch of chunk.toString("utf8").replace(ESCAPE, "")) {
        if (ch === "\r" || ch === "\n") { finish(value); return; }
        if (ch === "\x03" || (ch === "\x04" && !value)) { finish(null); return; }
        if (ch === "\x7f" || ch === "\b") {
          if (value) { value = [...value].slice(0, -1).join(""); if (!secret) stderr.write("\b \b"); }
          continue;
        }
        if (ch === "\x15") { if (!secret) stderr.write("\r\x1b[2K" + label.trimEnd() + " "); value = ""; continue; }
        if (ch < " ") continue;
        if (value.length >= 8000) continue;
        value += ch; if (!secret) stderr.write(ch);
      }
    };
    stderr.write(label.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "").trimEnd() + " ");
    stdin.setRawMode(true); stdin.resume(); stdin.on("data", onData);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
