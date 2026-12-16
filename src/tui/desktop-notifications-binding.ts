import { tr } from "./i18n.js";
import type { ExtensionHost } from "../extensions/loader.js";
import { DesktopNotifier, desktopNotificationsExtension } from "../notifications/desktop.js";

export const DESKTOP_NOTIFICATIONS_BUNDLE = "talos-desktop-notifications";

export interface DesktopNotificationsHarness {
  readonly host: Pick<ExtensionHost, "setBundle">;
  readonly config: { readonly cwd: string; readonly permMode: string };
}

export async function bindDesktopNotifications(harness: DesktopNotificationsHarness, env: NodeJS.ProcessEnv,
  notifier: DesktopNotifier = new DesktopNotifier({ env })): Promise<DesktopNotifier> {
  await harness.host.setBundle(DESKTOP_NOTIFICATIONS_BUNDLE, desktopNotificationsExtension({
    notifier,
    cwd: () => harness.config.cwd,
    permMode: () => harness.config.permMode,
    labels: {
      finished: () => tr("Talos ha finito", "Talos has finished"),
      finishedBody: () => tr("Il turno è completato.", "The turn is complete."),
      permission: () => tr("Talos chiede una conferma", "Talos asks for a confirmation"),
      question: () => tr("Talos ti fa una domanda", "Talos asks you a question"),
      started: () => tr("Nuova chat di Talos", "New Talos chat"),
      startedBody: folder => tr("Chat avviata in {folder}.", "Chat started in {folder}.", { folder: folder || "~" }),
    },
  }));
  return notifier;
}
