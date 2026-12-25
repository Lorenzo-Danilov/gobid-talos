import type { Harness } from "../core/bootstrap.js";
import { sessionNotices } from "../tui/session-notices.js";

export function announceSessionNotices(harness: Harness): void {
  setTimeout(() => {
    for (const notice of sessionNotices(harness)) harness.host.currentContext().ui.notify(notice, "warn");
  }, 0);
}
