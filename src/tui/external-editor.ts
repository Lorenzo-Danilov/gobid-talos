import { errorText } from "../core/values.js";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { interactiveTerminalEnv } from "../mcp/terminal-prompt.js";
import { tr } from "./i18n.js";
import type { InputControl } from "./repl.js";
import { selectorClosed } from "./selector.js";
import { withScreenLoan } from "./screen-loan.js";
import { enterBorrowedScreen, leaveBorrowedScreen } from "./terminal-handover.js";

const UNSAFE = /[\x00-\x08\x0b-\x1f\x7f]/g;
const BYTE_ORDER_MARK = 0xfeff;
const MAX_TEXT = 256_000;
const FALLBACK = 'if command -v nano >/dev/null 2>&1; then exec nano "$1"; else exec vi "$1"; fi';

export interface EditorCommand { readonly command: string; readonly args: readonly string[]; readonly shell: boolean }

export function editorCommand(env: NodeJS.ProcessEnv, file: string, platform: NodeJS.Platform = process.platform): EditorCommand {
  const chosen = env["VISUAL"]?.trim() || env["EDITOR"]?.trim();
  if (platform === "win32") return { command: `${chosen || "notepad"} "${file}"`, args: [], shell: true };
  return { command: "/bin/sh", args: ["-c", chosen ? chosen + ' "$1"' : FALLBACK, "sh", file], shell: false };
}

export function editedText(raw: string): string {
  const text = raw.charCodeAt(0) === BYTE_ORDER_MARK ? raw.slice(1) : raw;
  return text.replace(/\r\n?/g, "\n").replace(UNSAFE, "").replace(/\n$/, "");
}

export type RunEditor = (command: EditorCommand, env: NodeJS.ProcessEnv, signal: AbortSignal) => Promise<number>;

const runInTerminal: RunEditor = (editor, env, signal) => new Promise((resolve, reject) => {
  const ignore = (): void => {};
  const child = spawn(editor.command, editor.args, { env: interactiveTerminalEnv(env), stdio: "inherit", shell: editor.shell });
  const abort = (): void => { child.kill("SIGTERM"); };
  const finish = (): void => { process.off("SIGINT", ignore); signal.removeEventListener("abort", abort); };
  process.on("SIGINT", ignore);
  signal.addEventListener("abort", abort, { once: true });
  child.once("error", error => { finish(); reject(error); });
  child.once("close", code => { finish(); resolve(code ?? -1); });
});

export async function editText(text: string, env: NodeJS.ProcessEnv, signal: AbortSignal, run: RunEditor = runInTerminal): Promise<string | null> {
  const folder = await mkdtemp(join(tmpdir(), "talos-message-")), file = join(folder, "MESSAGE.md");
  try {
    await writeFile(file, text, { mode: 0o600 });
    if (await run(editorCommand(env, file), env, signal) !== 0 || signal.aborted) return null;
    const edited = editedText(await readFile(file, "utf8"));
    if (edited.length > MAX_TEXT) throw new Error(tr("Il messaggio è troppo lungo", "The message is too long"));
    return edited;
  } finally { await rm(folder, { recursive: true, force: true }); }
}

type EditorControl = Pick<InputControl, "setOverlay" | "pause" | "resume" | "refresh" | "composerText" | "replaceComposer" | "setRoomStatus">;

export async function editMessage(ctl: EditorControl, env: NodeJS.ProcessEnv, signal: AbortSignal, initial?: string, run?: RunEditor): Promise<void> {
  const say = (text: string): void => { ctl.setRoomStatus?.(text, "done"); };
  await selectorClosed();
  const current = ctl.composerText?.();
  if (current === undefined || !run && (!process.stdin.isTTY || !process.stdout.isTTY)) return say(tr("Qui l'editor non è disponibile.", "The editor is not available here."));
  let edited: string | null = null, failure = "";
  const lent = await withScreenLoan(ctl, signal, async () => {
    ctl.setOverlay(null);
    ctl.pause();
    try {
      if (!run) { process.stdin.setRawMode?.(false); process.stdin.pause(); process.stdout.write(enterBorrowedScreen()); }
      edited = await editText(initial || current, env, signal, run);
    } catch (error) { failure = errorText(error); }
    finally {
      if (!run) process.stdout.write(leaveBorrowedScreen(env["TALOS_NATIVE_SCROLL"] === "1"));
      ctl.resume();
      ctl.refresh?.();
    }
  });
  if (!lent) return;
  if (failure) return say(tr("Editor non riuscito: {error}", "The editor failed: {error}", { error: failure }));
  if (edited === null) return say(tr("L'editor si è chiuso con un errore: il messaggio è rimasto com'era. Puoi sceglierne un altro con VISUAL o EDITOR.", "The editor closed with an error: your message is unchanged. You can choose another one with VISUAL or EDITOR."));
  if (!ctl.replaceComposer?.(edited)) say(tr("Non posso scrivere nel campo del messaggio adesso.", "The message field cannot be changed right now."));
}
