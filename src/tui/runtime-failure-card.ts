import { wrapStyledLine } from "./sidebar-layout.js";
import { redactSecrets } from "../core/secrets.js";
import { fitLine, oneLine, plainText, wrapText } from "./terminal-text.js";
import { runtimeError } from "./runtime-error.js";
import { tr } from "./i18n.js";

export interface RuntimeFailure {
  readonly title: string;
  readonly detail: string;
  readonly hint?: string;
  readonly resumable: boolean;
}
export function runtimeFailure(message: string): RuntimeFailure {
  const text = plainText(message).replace(/^\s*(?:[×✗!]\s*)?(?:Error|Errore):\s*/i, "").trim();
  const hint = tr("Le operazioni gia' eseguite restano conservate.", "Operations already completed are preserved.");
  if (/EOF prematuro|premature EOF|connection (?:closed|reset)|ECONNRESET|socket hang up/i.test(text))
    return { title: tr("Risposta interrotta", "Response interrupted"),
      detail: tr("La connessione al provider si e' chiusa prima della fine della risposta.", "The provider connection closed before the response finished."), hint, resumable: true };
  if (/primo token|first token/i.test(text)) return {
    title: tr("Il provider non ha risposto in tempo", "The provider did not respond in time"),
    detail: tr("Nessun output ricevuto entro il limite di attesa.", "No output received within the waiting limit."), hint, resumable: true };
  if (/streaming.*inattivita|stream.*idle|streaming senza dati/i.test(text)) return {
    title: tr("Connessione senza nuovi dati", "Connection stopped sending data"),
    detail: tr("Il provider ha smesso di inviare dati; il turno e' stato fermato.", "The provider stopped sending data; the turn was stopped."), hint, resumable: true };
  if (/limite raggiunto|insufficient[_ ]quota|credit balance is too low|quota.*(?:esaurit|exceed|exhaust)/i.test(text)) return {
    title: tr("Limite di utilizzo raggiunto", "Usage limit reached"),
    detail: tr("Il provider ha esaurito la quota o il credito disponibile.", "The provider has reached its usage or credit limit."),
    hint: tr("Controlla i dettagli per il reset o cambia provider con /models.", "Check details for the reset time or change provider with /models."), resumable: false };
  if (/sovraccaric|overload|\b529\b|\b(?:429|502|503|504)\b/i.test(text)) return {
    title: tr("Provider temporaneamente occupato", "Provider temporarily busy"),
    detail: tr("Il provider segnala un sovraccarico o un errore temporaneo.", "The provider reports an overload or temporary error."),
    hint: tr("Puoi riprovare o scegliere un altro provider con /models.", "You can retry or choose another provider with /models."), resumable: true };
  if (/authentication_error|invalid_api_key|invalid_grant|\b401\b|(?:token|accesso).*(?:scadut|non valid)/i.test(text)) return {
    title: tr("Accesso al provider da rinnovare", "Provider sign-in needs renewal"),
    detail: tr("Usa /login per accedere o rileggere le credenziali aggiornate.", "Use /login to sign in or reload updated credentials."), resumable: false };
  return { title: tr("Operazione non riuscita", "Operation failed"),
    detail: oneLine(redactSecrets(runtimeError(text))).slice(0, 2000), resumable: false };
}

export function runtimeFailureCard(message: string, columns: number, options: {
  readonly compact?: boolean; readonly allowResume?: boolean;
  readonly heading?: (text: string) => string; readonly muted?: (text: string) => string;
} = {}): readonly string[] {
  const width = Math.max(1, columns - 1), inner = Math.max(1, width - 2);
  const failure = runtimeFailure(message), heading = options.heading ?? (text => text), muted = options.muted ?? (text => text);
  const button = (id: string, label: string) => `\x1b]8;;talos-error:${id}\x1b\\[ ${label} ]\x1b]8;;\x1b\\`;
  const actions = [failure.resumable && options.allowResume ? button("resume", tr("Continua", "Continue")) : "",
    button("details", tr("Dettagli", "Details"))].filter(Boolean).join(" ");
  const detail = wrapText(failure.detail, inner).slice(0, options.compact ? 1 : 2);
  return [fitLine("  " + heading("! " + failure.title), width),
    ...detail.map(row => fitLine("  " + muted(row), width)),
    ...(!options.compact && failure.hint ? [fitLine("  " + muted(failure.hint), width)] : []),
    ...wrapStyledLine(actions, inner).slice(0, 2).map(row => "  " + row)];
}
