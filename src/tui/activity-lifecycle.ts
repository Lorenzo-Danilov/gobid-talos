import type { ActivityGroup } from "./activity-screen.js";

export class ActivityLifecycle {
  private baseline = "";
  private inTurn = false;
  private active = false;
  get visible(): boolean { return this.active; }
  reset(): void { this.inTurn = false; this.active = false; this.baseline = ""; }
  begin(groups: readonly ActivityGroup[]): void {
    this.baseline = JSON.stringify(groups); this.inTurn = true; this.active = false;
  }
  observe(groups: readonly ActivityGroup[]): void {
    if (this.inTurn && JSON.stringify(groups) !== this.baseline) this.active = true;
  }
  finish(groups: readonly ActivityGroup[]): boolean {
    this.observe(groups); this.inTurn = false;
    return this.active;
  }
}
