import { shimmerText } from "./compaction-status.js";
import { tr } from "./i18n.js";
import { reducedMotion } from "./reduced-motion.js";

const namingLabel = (): string => tr("Do un titolo alla chat", "Naming this chat");

export class SessionNamingNotice {
  private title = "";
  private startedAt = 0;
  private pending = false;
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly refresh: () => void) {}

  show(title: string): void {
    this.clear();
    this.title = title;
    this.startedAt = Date.now();
    let showingTitle = false;
    this.timer = setInterval(() => {
      if (!this.pending && Date.now() - this.startedAt >= 5900) this.clear();
      else if (this.pending || Date.now() - this.startedAt < 900 || !showingTitle) {
        showingTitle = Date.now() - this.startedAt >= 900;
        this.refresh();
      }
    }, 100);
    this.timer.unref?.();
    this.refresh();
  }

  start(): void {
    this.show(namingLabel());
    this.pending = true;
  }

  finish(title: string): void {
    this.show(title);
    this.startedAt = Date.now() - 900;
    this.refresh();
  }

  lines(now = Date.now()): readonly string[] {
    if (!this.title) return [];
    const elapsed = Math.max(0, now - this.startedAt);
    if (!this.pending && elapsed >= 5900) return [];
    if (!this.pending && elapsed >= 900) return [this.title];
    const frame = reducedMotion() ? 0 : Math.floor(elapsed / 100);
    return [shimmerText(namingLabel(), frame)];
  }

  line(now = Date.now()): string { return this.lines(now).join("\n"); }

  clear(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.title = "";
    this.pending = false;
    this.refresh();
  }
}
