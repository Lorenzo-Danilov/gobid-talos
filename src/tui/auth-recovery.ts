import { tr } from "./i18n.js";

export interface AuthRecovery {
  readonly provider: string;
  readonly label: string;
  readonly command?: readonly string[];
}

export function authenticationRecovery(provider: string | undefined, message: string): AuthRecovery | undefined {
  if (!provider || !/(?:\b401\b|authentication_error|invalid_api_key|invalid[_ ]?(?:access[_ ]?)?token|expired[_ ]?token|(?:token|accesso)[^\n]{0,80}(?:non valido|scaduto)|unauthenticated|unauthorized|invalid_grant)/i.test(message)) return;
  switch (provider) {
    case "claude-code": return { provider, label: "Claude Code", command: ["claude", "auth", "login"] };
    case "chatgpt": return { provider, label: "ChatGPT / Codex", command: ["codex", "login"] };
    case "gemini-cli": return { provider, label: "Gemini", command: ["gemini"] };
    default: return { provider, label: provider };
  }
}

export type AuthRecoveryAction = "login" | "reload" | "providers";
export function authRecoveryOptions(recovery: AuthRecovery) {
  return [
    ...(recovery.command ? [{ key: "login", value: "login" as const,
      label: tr("Accedi con il provider (OAuth)", "Sign in with provider (OAuth)"),
      detail: tr("Avvia {command} da Talos; al termine ricarica l'accesso", "Launch {command} from Talos; reload sign-in when finished", { command: recovery.command.join(" ") }) }] : []),
    { key: "reload", value: "reload" as const,
      label: tr("Ho gia' fatto login: rileggi le credenziali", "Already signed in: reload credentials"),
      detail: tr("Usa l'accesso aggiornato senza riavviare Talos", "Use the updated sign-in without restarting Talos") },
    { key: "providers", value: "providers" as const,
      label: tr("Gestisci accessi o cambia provider", "Manage sign-ins or change provider"),
      detail: tr("OAuth, API key e altri modelli", "OAuth, API keys and other models") },
  ];
}

export function authRecoveryNotice(recovery: AuthRecovery): string {
  return tr("Accesso a {provider} scaduto o non valido. La conversazione e le modifiche gia' eseguite restano conservate.",
    "Sign-in to {provider} expired or invalid. Your conversation and changes already made are preserved.", { provider: recovery.label })
    + "\n" + tr("Usa /login per accedere o rileggere le credenziali; /models per cambiare provider.",
      "Use /login to sign in or reload credentials; /models to change provider.");
}
