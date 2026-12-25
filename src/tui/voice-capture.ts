import { tr } from "./i18n.js";
import { motionStep } from "./reduced-motion.js";

const PULSE = ["●", "◉", "○", "◉"] as const;
const RED = [255, 92, 92] as const;
const DIM_RED = [150, 60, 60] as const;

function rgb(color: readonly [number, number, number], text: string): string {
  return `\x1b[38;2;${color[0]};${color[1]};${color[2]}m${text}\x1b[39m`;
}

export class VoiceCaptureIndicator {
  private on = false;
  private frame = 0;
  private timer?: NodeJS.Timeout;

  constructor(private readonly repaint: () => void, private readonly intervalMs = 420) {}

  get active(): boolean { return this.on; }

  set(active: boolean): void {
    if (active === this.on) return;
    this.on = active;
    this.frame = 0;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (active) {
      this.timer = setInterval(() => { this.frame = (this.frame + motionStep()) % PULSE.length; this.repaint(); }, this.intervalMs);
      this.timer.unref?.();
    }
    this.repaint();
  }

  edge(): string {
    return rgb(this.frame % 2 === 0 ? RED : DIM_RED, "▌");
  }

  placeholder(key: string, insert = false): string {
    return rgb(RED, insert ? `${PULSE[this.frame]} ${tr("Ti ascolto… parla ora · {key} per inserire il testo", "Listening… speak now · {key} to insert the text", { key })}` : `${PULSE[this.frame]} ${tr("Ti ascolto… parla ora · {key} per inviare", "Listening… speak now · {key} to send", { key })}`);
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.on = false;
  }
}
