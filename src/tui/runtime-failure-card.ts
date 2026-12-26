import { wrapStyledLine } from "./sidebar-layout.js";
import { redactSecrets } from "../core/secrets.js";
import { fitLine, oneLine, plainText, wrapText } from "./terminal-text.js";
import { budgetError, repeatError, runtimeError } from "./runtime-error.js";
import { tr } from "./i18n.js";

export interface RuntimeFailure {
  readonly title: string;
  readonly detail: string;
  readonly hint?: string;
  readonly resumable: boolean;
}
const PROVIDER_NAMES = ["Claude Code", "ChatGPT", "Codex", "OpenAI", "Anthropic", "Gemini", "Google", "OpenRouter", "xAI", "DeepSeek",
  "Mistral", "Together", "NVIDIA", "MiniMax", "Ollama", "LM Studio"];

export function failureProvider(text: string): string | undefined {
  const lower = text.toLowerCase();
  return PROVIDER_NAMES.map(name => ({ name, at: lower.indexOf(name.toLowerCase()) })).filter(hit => hit.at >= 0)
    .sort((a, b) => a.at - b.at)[0]?.name;
}

export function unavailableModel(text: string): string | undefined {
  if (!/model_not_found|model_not_in_accessible_catalog|model[^\n]{0,80}(?:is not supported|does not exist|not available|non (?:e'|è) disponibile)/i.test(text)) return;
  return /(?:the|il modello)\s+['"`]([^'"`]{1,80})['"`]/i.exec(text)?.[1] ?? /model["']?\s*:\s*["']([^"']{1,80})["']/i.exec(text)?.[1] ?? "";
}

export function runtimeFailure(message: string): RuntimeFailure {
  const text = plainText(message).replace(/^\s*(?:[×✗!]\s*)?(?:Error|Errore):\s*/i, "").trim();
  const hint = tr("Le operazioni già eseguite restano conservate.", "Operations already completed are preserved.");
  const limit = budgetError(text);
  if (limit) return { title: tr("Tetto raggiunto", "Limit reached"), detail: limit,
    hint: tr("Il conteggio riparte quando scrivi una nuova richiesta.", "The count starts again when you write a new request."), resumable: / raggiunto: /.test(text) };
  const repeated = repeatError(text);
  if (repeated) return { title: tr("Stavo girando a vuoto", "I was going in circles"), detail: repeated,
    hint: tr("Dimmi come procedere, oppure scegli Continua.", "Tell me how to proceed, or choose Continue."), resumable: true };
  if (/sospensione del computer|computer si e' sospeso/i.test(text)) return {
    title: tr("Il PC si è sospeso più volte", "Your computer kept going to sleep"),
    detail: tr("Ho già ripreso da solo più volte; mi sono fermato per non ripetere ancora la stessa richiesta.", "I already resumed several times; I stopped so the same request is not repeated again."), hint, resumable: true };
  if (/EOF prematuro|premature EOF|connection (?:closed|reset)|ECONNRESET|socket hang up/i.test(text))
    return { title: tr("Risposta interrotta", "Response interrupted"),
      detail: tr("La connessione al provider si è chiusa prima della fine della risposta.", "The provider connection closed before the response finished."), hint, resumable: true };
  if (/fetch failed|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|network error/i.test(text)) return {
    title: tr("Connessione non riuscita", "Could not connect"),
    detail: tr("Talos non riesce a raggiungere il provider. Controlla la rete e riprova.", "Talos cannot reach the provider. Check your network and try again."), hint, resumable: true };
  if (/primo token|first token/i.test(text)) return {
    title: tr("Il provider non ha risposto in tempo", "The provider did not respond in time"),
    detail: tr("Nessun output ricevuto entro il limite di attesa.", "No output received within the waiting limit."), hint, resumable: true };
  if (/streaming.*inattivita|stream.*idle|streaming senza dati/i.test(text)) return {
    title: tr("Connessione senza nuovi dati", "Connection stopped sending data"),
    detail: tr("Il provider ha smesso di inviare dati; il turno è stato fermato.", "The provider stopped sending data; the turn was stopped."), hint, resumable: true };
  if (/limite raggiunto|insufficient[_ ]quota|credit balance is too low|quota.*(?:esaurit|exceed|exhaust)/i.test(text)) return {
    title: tr("Limite di utilizzo raggiunto", "Usage limit reached"),
    detail: tr("Il provider ha esaurito la quota o il credito disponibile.", "The provider has reached its usage or credit limit."),
    hint: tr("Controlla i dettagli per il reset o cambia provider con /models.", "Check details for the reset time or change provider with /models."), resumable: false };
  if (/sovraccaric|overload|\b529\b|\b(?:429|502|503|504)\b/i.test(text)) return {
    title: tr("Provider temporaneamente occupato", "Provider temporarily busy"),
    detail: tr("Il provider segnala un sovraccarico o un errore temporaneo.", "The provider reports an overload or temporary error."),
    hint: tr("Puoi riprovare o scegliere un altro provider con /models.", "You can retry or choose another provider with /models."), resumable: true };
  const provider = failureProvider(text);
  const model = unavailableModel(text);
  if (model !== undefined) return {
    title: provider ? tr("Modello non disponibile con il tuo account {provider}", "Model not available with your {provider} account", { provider })
      : tr("Modello non disponibile con questo account", "Model not available with this account"),
    detail: model ? tr("Il modello {model} non è incluso nel tuo accesso. Scegli un altro modello con /model.", "The model {model} is not included in your sign-in. Choose another model with /model.", { model })
      : tr("Il modello scelto non è incluso nel tuo accesso. Scegli un altro modello con /model.", "The selected model is not included in your sign-in. Choose another model with /model."),
    hint: tr("Oppure accedi con un altro account o provider da /login. La conversazione resta conservata.", "Or sign in with another account or provider from /login. Your conversation is preserved."), resumable: false };
  if (/authentication_error|invalid_api_key|invalid_grant|\b401\b|unauthorized|unauthenticated|(?:token|accesso).*(?:scadut|non valid)/i.test(text)) return {
    title: provider ? tr("Accedi a {provider} per continuare", "Sign in to {provider} to continue", { provider })
      : tr("Accesso al provider da rinnovare", "Provider sign-in needs renewal"),
    detail: provider ? tr("L'accesso a {provider} è scaduto o non è valido. Scrivi /login e scegli {provider}.", "Your {provider} sign-in expired or is invalid. Type /login and choose {provider}.", { provider })
      : tr("Usa /login per accedere o rileggere le credenziali aggiornate.", "Use /login to sign in or reload updated credentials."),
    hint: tr("La conversazione resta conservata; dopo l'accesso puoi continuare da qui.", "Your conversation is preserved; after signing in you can continue from here."), resumable: false };
  return { title: tr("Operazione non riuscita", "Operation failed"),
    detail: oneLine(redactSecrets(runtimeError(text))).slice(0, 2000), resumable: false };
}

export function failureTrace(message: string): string {
  const { title } = runtimeFailure(message);
  return title === tr("Operazione non riuscita", "Operation failed") ? tr("Risposta interrotta", "Response interrupted") : title;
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
  const detail = wrapText(failure.detail, inner, true).slice(0, options.compact ? 1 : 2);
  return [fitLine("  " + heading("! " + failure.title), width),
    ...detail.map(row => fitLine("  " + muted(row), width)),
    ...(!options.compact && failure.hint ? [fitLine("  " + muted(failure.hint), width)] : []),
    ...wrapStyledLine(actions, inner).slice(0, 2).map(row => "  " + row)];
}
