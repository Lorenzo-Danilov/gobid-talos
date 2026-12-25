import { tr } from "./i18n.js";
import type { DesktopNotifier, SendOutcome } from "../notifications/desktop.js";
import { notificationRequirement, type NotificationPlatform } from "../notifications/platform.js";
import { readNotificationSettings, saveNotificationSettings } from "../notifications/settings.js";
import { detectTerminalProtocol, notificationMethod, NOTIFICATION_METHODS, type NotificationMethod } from "../notifications/terminal.js";
import { ChoiceModalScreen, type ChoiceModalContent } from "./choice-modal.js";
import type { MemoryPalette } from "./memory-palette.js";

export interface NotificationCommandHost {
  readonly env: NodeJS.ProcessEnv;
  readonly notifier: DesktopNotifier;
  readonly notify: (message: string, error?: boolean) => void;
}

export const NOTIFICATION_USAGE = "/notification on | off | status | test | sound on | sound off | style talos | style system | method auto | desktop | osc777 | osc9 | osc99";

export function platformLabel(platform: NotificationPlatform, backend: string | undefined): string {
  if (backend?.startsWith("osc")) return tr("avviso del terminale · {protocol}", "terminal alert · {protocol}", { protocol: backend.toUpperCase().replace("OSC", "OSC ") });
  if (platform === "wsl") return backend === "linux-notify-send" ? "WSL · notify-send" : "WSL → Windows";
  if (platform === "windows") return "Windows";
  if (platform === "macos") return "macOS";
  if (platform === "linux") return "Linux · notify-send";
  return tr("piattaforma non supportata", "unsupported platform");
}

function missingBackend(host: NotificationCommandHost): string {
  const requirement = notificationRequirement(host.notifier.platform);
  return requirement
    ? tr("manca {requirement}", "{requirement} is missing", { requirement })
    : tr("piattaforma non supportata", "unsupported platform");
}

const METHOD_TERMINALS: Readonly<Record<string, string>> = { osc777: "Ghostty, WezTerm, foot", osc9: "iTerm2, Warp", osc99: "kitty" };

function methodChoice(method: NotificationMethod, host: NotificationCommandHost): { readonly label: string; readonly detail: string } {
  if (method === "auto") return { label: tr("Automatico", "Automatic"), detail: detectTerminalProtocol(host.env)
    ? tr("via SSH avvisa il tuo terminale", "over SSH it alerts your terminal") : tr("sceglie Talos", "Talos chooses") };
  if (method === "desktop") return { label: tr("Questo computer", "This computer"), detail: tr("dove gira Talos", "where Talos runs") };
  return { label: tr("Terminale {protocol}", "Terminal {protocol}", { protocol: method.toUpperCase().replace("OSC", "OSC ") }), detail: METHOD_TERMINALS[method]! };
}

function windowsDesktop(host: NotificationCommandHost): boolean {
  const backend = host.notifier.backend();
  return backend === "windows-popup" || backend === "windows-toast";
}

function statusLine(host: NotificationCommandHost): string {
  const settings = readNotificationSettings(host.env), backend = host.notifier.backend();
  const parts = [
    settings.enabled ? tr("Notifiche desktop attive", "Desktop notifications on") : tr("Notifiche desktop spente", "Desktop notifications off"),
    settings.sound ? tr("suono attivo", "sound on") : tr("senza suono", "muted"),
    ...(windowsDesktop(host) ? [settings.style === "talos" ? tr("riquadro Talos", "Talos popup") : tr("notifica di sistema", "system notification")] : []),
    backend ? platformLabel(host.notifier.platform, backend) : missingBackend(host),
  ];
  if (backend?.startsWith("osc") && host.env["TMUX"]) parts.push(tr("in tmux serve allow-passthrough on", "tmux needs allow-passthrough on"));
  if (settings.methodForced) parts.push(tr("modo scelto da TALOS_NOTIFICATION_METHOD", "method set by TALOS_NOTIFICATION_METHOD"));
  if (settings.forcedByEnv) parts.push(tr("impostate da TALOS_NOTIFICATIONS", "set by TALOS_NOTIFICATIONS"));
  return parts.join(" · ");
}

function testOutcome(outcome: SendOutcome, host: NotificationCommandHost): { readonly text: string; readonly error: boolean } {
  if (outcome.sent) return { text: tr("Notifica di prova inviata · {platform}", "Test notification sent · {platform}",
    { platform: platformLabel(host.notifier.platform, outcome.backend) }), error: false };
  if (outcome.reason === "unsupported") return { text: tr("Notifica non inviata: {reason}", "Notification not sent: {reason}", { reason: missingBackend(host) }), error: true };
  return { text: tr("Notifica non inviata: {reason}", "Notification not sent: {reason}", { reason: outcome.detail ?? outcome.reason }), error: true };
}

export function notificationModalContent(host: NotificationCommandHost): ChoiceModalContent {
  const settings = readNotificationSettings(host.env), backend = host.notifier.backend();
  return {
    title: tr("Notifiche desktop", "Desktop notifications"),
    status: statusLine(host),
    intro: tr("Talos ti avvisa sul desktop quando avvii una chat, finisce un turno, chiede un permesso o ti fa una domanda. La scelta vale per tutte le sessioni.",
      "Talos alerts you on the desktop when you start a chat, it finishes a turn, needs a permission or asks you a question. The choice applies to every session."),
    sections: [
      { heading: tr("Notifiche", "Notifications"), choices: [
        { label: tr("Accese", "On"), detail: backend ? platformLabel(host.notifier.platform, backend) : missingBackend(host), command: "/notification on", current: settings.enabled },
        { label: tr("Spente", "Off"), detail: tr("nessun avviso", "no alerts"), command: "/notification off", current: !settings.enabled },
      ] },
      { heading: tr("Suono", "Sound"), choices: [
        { label: tr("Attivo", "On"), detail: tr("suono di sistema", "system sound"), command: "/notification sound on", current: settings.sound },
        { label: tr("Muto", "Muted"), detail: tr("solo il messaggio", "message only"), command: "/notification sound off", current: !settings.sound },
      ] },
      { heading: tr("Come avvisare", "How to alert"), choices: NOTIFICATION_METHODS.map(method => ({ ...methodChoice(method, host),
        command: "/notification method " + method, current: settings.method === method })) },
      ...(windowsDesktop(host) ? [{ heading: tr("Stile su Windows", "Style on Windows"), choices: [
        { label: tr("Riquadro Talos", "Talos popup"), detail: tr("animato, colori del tema", "animated, theme colors"), command: "/notification style talos", current: settings.style === "talos" },
        { label: tr("Notifica di sistema", "System notification"), detail: tr("centro notifiche", "notification center"), command: "/notification style system", current: settings.style === "system" },
      ] }] : []),
    ],
    ...(settings.forcedByEnv ? { warning: tr("TALOS_NOTIFICATIONS ha la precedenza su questa scelta.", "TALOS_NOTIFICATIONS overrides this choice.") } : {}),
    ...(!backend ? { warning: tr("Non posso mostrare notifiche: {reason}.", "Notifications cannot be shown: {reason}.", { reason: missingBackend(host) }) } : {}),
    footer: { label: tr("Invia prova", "Send test"), command: "/notification test", key: "t" },
    hint: tr("↑↓ scegli · Invio applica · t prova · Esc chiudi", "↑↓ choose · Enter apply · t test · Esc close"),
    closeLabel: tr("Esc Chiudi", "Esc Close"),
  };
}

export function notificationModal(host: NotificationCommandHost, close: () => void, palette?: () => MemoryPalette): ChoiceModalScreen {
  return new ChoiceModalScreen({ content: () => notificationModalContent(host), close, stayOpen: true, ...(palette ? { palette } : {}),
    run: command => runNotificationCommand(command.replace(/^\/notification\b/, ""), host) });
}

export function runNotificationCommand(args: string, host: NotificationCommandHost): void {
  const words = args.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const [verb = "status", value] = words;
  if ((verb === "on" || verb === "off") && !value) {
    const enabled = verb === "on";
    if (!saveNotificationSettings(host.env, { enabled })) {
      host.notify(tr("Impossibile salvare le impostazioni delle notifiche.", "Could not save notification settings."), true);
      return;
    }
    if (enabled) {
      const outcome = host.notifier.send({ title: tr("Notifiche di Talos attive", "Talos notifications on"),
        body: tr("Ti avviso quando finisco, chiedo un permesso o ti faccio una domanda.", "I will tell you when I finish, need a permission or ask you a question.") });
      if (!outcome.sent && outcome.reason === "unsupported") {
        host.notify(tr("Notifiche attivate, ma non posso mostrarle: {reason}.", "Notifications enabled, but they cannot be shown: {reason}.", { reason: missingBackend(host) }), true);
        return;
      }
    }
    host.notify(statusLine(host));
    return;
  }
  if (verb === "sound" && (value === "on" || value === "off") && words.length === 2) {
    if (!saveNotificationSettings(host.env, { sound: value === "on" })) {
      host.notify(tr("Impossibile salvare le impostazioni delle notifiche.", "Could not save notification settings."), true);
      return;
    }
    host.notify(statusLine(host));
    return;
  }
  if (verb === "style" && (value === "talos" || value === "system") && words.length === 2) {
    if (!saveNotificationSettings(host.env, { style: value })) {
      host.notify(tr("Impossibile salvare le impostazioni delle notifiche.", "Could not save notification settings."), true);
      return;
    }
    host.notify(statusLine(host));
    return;
  }
  const method = verb === "method" && words.length === 2 ? notificationMethod(value) : undefined;
  if (method) {
    if (!saveNotificationSettings(host.env, { method })) {
      host.notify(tr("Impossibile salvare le impostazioni delle notifiche.", "Could not save notification settings."), true);
      return;
    }
    host.notify(statusLine(host));
    return;
  }
  if (verb === "test" && !value) {
    const outcome = testOutcome(host.notifier.send({ title: tr("Prova di Talos", "Talos test"),
      body: tr("Le notifiche desktop funzionano.", "Desktop notifications work.") }, { force: true }), host);
    host.notify(outcome.text, outcome.error);
    return;
  }
  if (verb === "status" && !value) {
    host.notify(`${statusLine(host)} · ${NOTIFICATION_USAGE}`);
    return;
  }
  host.notify(tr("Uso: {usage}", "Usage: {usage}", { usage: NOTIFICATION_USAGE }), true);
}
