import { tr } from "./i18n.js";

interface FastCommandHost {
  readonly model: string;
  readonly supported: boolean;
  readonly enabled: boolean;
  readonly setEnabled: (enabled: boolean) => void;
  readonly notify: (message: string, error?: boolean) => void;
}

export function runFastCommand(args: string, host: FastCommandHost): void {
  const arg = args.trim().toLowerCase();
  if (!["", "status", "on", "off"].includes(arg)) {
    host.notify(tr("Uso: /fast on, /fast off oppure /fast status.", "Usage: /fast on, /fast off or /fast status."), true);
    return;
  }
  if (!host.supported && arg !== "off") {
    host.notify(tr("Fast non disponibile per {model} con questa connessione.",
      "Fast is unavailable for {model} through this connection.", { model: host.model }), true);
    return;
  }
  const enabled = arg === "on" ? true : arg === "off" ? false : host.enabled;
  if (arg === "on" || arg === "off") host.setEnabled(enabled);
  const status = enabled && host.supported ? tr("attivato", "enabled") : tr("disattivato", "disabled");
  host.notify(tr("Fast {status} · {model}", "Fast {status} · {model}", { status, model: host.model })
    + (!host.supported ? " · " + tr("non disponibile con questa connessione", "unavailable through this connection")
      : arg === "" || arg === "status" ? " · /fast on | off" : ""));
}
