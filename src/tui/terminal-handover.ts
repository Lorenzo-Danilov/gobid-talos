import type { InteractiveTerminal, TerminalSize } from "../core/interactive-terminal.js";
import type { ToolContext } from "../core/types.js";
import type { TuiTheme } from "./branding.js";
import { tr } from "./i18n.js";
import { withScreenLoan } from "./screen-loan.js";
import { selectOption } from "./selector.js";
import { oneLine, plainText, truncateCells } from "./terminal-text.js";

const GIVE_BACK = /\x14|\x1b\[116(?::\d*)*;5(?::1)?u|\x1b\[27;5;116~/;
const SCREEN_SWITCH = /\x1b\[\?(?:1049|1047|47)[hl]/g;
const ENTER = "\x1b[?1049h\x1b[0m\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1004l\x1b[?1006l\x1b[?2004l\x1b[2J\x1b[H";
const LEAVE = "\x1b[0m\x1b[r\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1004l\x1b[?1006l\x1b[?2004l\x1b[?1l\x1b>\x1b[?7h\x1b[?25h\x1b[=0u\x1b[>4m\x1b[2J\x1b[H\x1b[?1049l";
export const RELEASE_SCREEN = LEAVE;
export const FULL_SCREEN_MODES = "\x1b[?1049h\x1b[?2004h";
const NATIVE_SCROLL_MODES = "\x1b[?2004h";

export const enterBorrowedScreen = (): string => ENTER;
export const leaveBorrowedScreen = (nativeScroll: boolean): string => LEAVE + (nativeScroll ? NATIVE_SCROLL_MODES : FULL_SCREEN_MODES);

export interface HandoverIo {
  readonly input: NodeJS.ReadableStream & { readonly isRaw?: boolean; setRawMode?(raw: boolean): unknown };
  readonly output: NodeJS.WritableStream & { readonly columns?: number; readonly rows?: number };
  readonly modesAfter?: string;
}

export async function lendTerminal(terminal: InteractiveTerminal, notice: string, io: HandoverIo, signal: AbortSignal): Promise<void> {
  const { input, output } = io, wasRaw = input.isRaw === true;
  const size = (): TerminalSize => ({ columns: output.columns || 80, rows: output.rows || 24 });
  output.write(ENTER);
  const control = terminal.handToPerson(size(), data => { output.write(data.replace(SCREEN_SWITCH, "\x1b[2J\x1b[H")); });
  output.write((control.fullScreen ? "" : notice + "\r\n\r\n") + control.screen.replace(SCREEN_SWITCH, ""));
  let giveBack = (): void => {};
  const returned = new Promise<void>(resolve => { giveBack = resolve; });
  const onData = (chunk: Buffer | string): void => {
    const text = chunk.toString(), stop = GIVE_BACK.exec(text);
    const typed = stop ? text.slice(0, stop.index) : text;
    if (typed) control.write(typed);
    if (stop) giveBack();
  };
  const onResize = (): void => control.resize(size());
  try {
    input.setRawMode?.(true);
    input.on("data", onData);
    input.resume();
    output.on("resize", onResize);
    signal.addEventListener("abort", giveBack, { once: true });
    if (signal.aborted) giveBack();
    await Promise.race([returned, control.ended]);
  } finally {
    input.off("data", onData);
    output.off("resize", onResize);
    signal.removeEventListener("abort", giveBack);
    await control.release();
    input.setRawMode?.(wasRaw);
    output.write(LEAVE + (io.modesAfter ?? ""));
  }
}

type Selector = Parameters<typeof selectOption>[0];
interface HandoverUi { readonly ctl: Selector["ctl"] & { refresh?(): void }; readonly theme: TuiTheme; readonly terminalColumns: () => number; readonly signal: AbortSignal; readonly nativeScroll: boolean }

export function terminalHandover(ui: HandoverUi): NonNullable<ToolContext["handTerminal"]> {
  return async ({ terminal, reason }, requestSignal) => {
    const io: HandoverIo = { input: process.stdin, output: process.stdout, modesAfter: ui.nativeScroll ? NATIVE_SCROLL_MODES : FULL_SCREEN_MODES }, signal = AbortSignal.any([ui.signal, requestSignal]);
    if (!process.stdin.isTTY || !process.stdout.isTTY || ui.ctl.linear) return "unavailable";
    const what = truncateCells(oneLine(plainText(reason)), 200);
    const choice = await selectOption({
      ctl: ui.ctl, theme: ui.theme, terminalColumns: ui.terminalColumns, signal, question: true,
      title: tr("Talos ti passa il terminale", "Talos is handing you the terminal"),
      hint: what + "\n" + tr("Quello che scrivi resta privato. Con Ctrl+T lo restituisci.", "What you type stays private. Press Ctrl+T to give it back."),
      options: [
        { key: "open", label: tr("Apri il terminale", "Open the terminal"), detail: truncateCells(oneLine(plainText(terminal.command)), 60), value: true },
        { key: "no", label: tr("Non ora", "Not now"), detail: tr("Talos prosegue senza", "Talos carries on without it"), value: false },
      ],
    });
    if (signal.aborted || choice?.value !== true) return "declined";
    if (!terminal.running) return "returned";
    const lent = await withScreenLoan(ui.ctl, signal, async () => {
      ui.ctl.setOverlay(null);
      ui.ctl.pause();
      try {
        if (terminal.running) await lendTerminal(terminal, ui.theme.bold(tr("Il terminale è tuo", "The terminal is yours")) + ui.theme.dim(" · " + what + " · " + tr("Ctrl+T per restituirlo a Talos", "Ctrl+T to give it back to Talos")), io, signal);
      } finally {
        ui.ctl.resume();
        ui.ctl.refresh?.();
      }
    });
    return lent ? "returned" : "declined";
  };
}
