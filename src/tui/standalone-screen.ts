import * as readline from "node:readline";
import { stdin, stdout } from "node:process";
import { PassThrough } from "node:stream";
import { SelectorMouseInput } from "./selector-mouse.js";
import type { ScreenKey, TerminalScreen } from "./terminal-screen.js";
import { screenReaderWanted } from "./screen-reader-env.js";

const ENTER = "\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1003h\x1b[?1006h\x1b[2J";
const LEAVE = "\x1b[0m\x1b[?1006l\x1b[?1003l\x1b[?1000l\x1b[?25h\x1b[?1049l";

export function standaloneScreenSupported(env: NodeJS.ProcessEnv): boolean {
  return Boolean(stdin.isTTY && stdout.isTTY) && typeof stdin.setRawMode === "function"
    && env["TALOS_CLASSIC_INPUT"] !== "1" && env["TERM"] !== "dumb" && !screenReaderWanted(env);
}

export function runStandaloneScreen(create: (close: () => void) => TerminalScreen): Promise<void> {
  return new Promise(resolve => {
    stdout.write(ENTER);
    const wasRaw = stdin.isRaw, keys = new PassThrough();
    let open = true;
    const draw = (): void => {
      if (!open) return;
      const rows = stdout.rows || 24, columns = stdout.columns || 80;
      stdout.write("\x1b[?2026h\x1b[H" + screen.render(columns, rows).slice(0, rows).map(row => row + "\x1b[K").join("\r\n") + "\x1b[J\x1b[?2026l");
    };
    const close = (): void => {
      if (!open) return;
      open = false;
      stdin.off("data", onData);
      stdout.off("resize", draw);
      decoder.dispose();
      keys.destroy();
      stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
      stdout.write(LEAVE);
      screen.dispose?.();
      resolve();
    };
    const decoder = new SelectorMouseInput(text => { if (open) keys.write(text); }, event => {
      if (!open) return;
      if (event.button === 64 || event.button === 65) { if (event.press) screen.scroll(event.button === 64 ? -1 : 1); draw(); return; }
      const hover = (event.button & 32) !== 0;
      if (!hover && (!event.press || event.button !== 0)) return;
      if (screen.pointer?.(event.x, event.y, !hover)) draw();
    });
    const onData = (chunk: Buffer | string): void => { decoder.push(chunk.toString()); };
    const screen = create(close);
    readline.emitKeypressEvents(keys);
    keys.on("keypress", (text: string | undefined, key: ScreenKey | undefined) => {
      if (!open) return;
      if (screen.key(text ?? "", key ?? {}) === "close") close(); else draw();
    });
    stdin.setRawMode(true);
    stdin.on("data", onData);
    stdin.resume();
    stdout.on("resize", draw);
    draw();
  });
}
