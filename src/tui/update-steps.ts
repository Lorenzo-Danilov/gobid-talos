import { PLAIN_PAINT, type UpdatePaint } from "./update-prompt.js";
import { tr } from "./i18n.js";
import { reducedMotion } from "./reduced-motion.js";

const SPINNER_FRAMES = ["◒", "◐", "◓", "◑"] as const;
const SPINNER_INTERVAL_MS = 90;

export type OutroTone = "success" | "neutral";

export interface UpdateSteps {
  intro(title: string): void;
  info(label: string, value: string): void;
  task<T>(label: string, run: () => Promise<T>, doneLabel: (value: T) => string | null): Promise<T>;
  outro(message: string, tone?: OutroTone): void;
  failure(message: string, detail?: string): void;
}

export function updateSteps(write: (text: string) => void, options: { readonly tty?: boolean; readonly paint?: UpdatePaint } = {}): UpdateSteps {
  const paint = options.paint ?? PLAIN_PAINT;
  const bar = paint.muted("│");
  const done = (label: string): void => write(`${paint.green("◇")}  ${label}\n${bar}\n`);
  return {
    intro: title => write(`\n${paint.muted("┌")}  ${paint.bold(title)}\n${bar}\n`),
    info: (label, value) => write(`${paint.green("◇")}  ${paint.muted(label)}  ${value}\n${bar}\n`),
    async task(label, run, doneLabel) {
      let frame = 0;
      const paintFrame = (): void => write(`\r\x1b[2K${paint.accent(SPINNER_FRAMES[frame++ % SPINNER_FRAMES.length]!)}  ${label}`);
      const timer = options.tty && !reducedMotion() ? setInterval(paintFrame, SPINNER_INTERVAL_MS) : undefined;
      if (options.tty) paintFrame();
      const clear = (): void => { if (timer) clearInterval(timer); if (options.tty) write("\r\x1b[2K"); };
      try {
        const value = await run();
        clear();
        const finished = doneLabel(value);
        if (finished !== null) done(finished);
        return value;
      } catch (error) {
        clear();
        write(`${paint.red("■")}  ${label}\n${bar}\n`);
        throw error;
      }
    },
    outro: (message, tone = "neutral") => write(`${paint.muted("└")}  ${tone === "success" ? paint.green(message) : message}\n\n`),
    failure: (message, detail) => write(`${paint.red("▲")}  ${message}\n${detail ? `${bar}  ${paint.muted(detail)}\n` : ""}`
      + `${paint.muted("└")}  ${paint.red(tr("Aggiornamento non riuscito", "Update failed"))}\n\n`),
  };
}
