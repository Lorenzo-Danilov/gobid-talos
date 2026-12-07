import type { ExchangeResult, OAuthFlow } from "./openrouter-auth.js";

export type ManualTranslator = (italian: string, english: string, values?: Readonly<Record<string, string | number>>) => string;
const defaultTranslation: ManualTranslator = (italian, _english, values) =>
  italian.replace(/\{(\w+)\}/g, (match, key: string) => String(values?.[key] ?? match));


export function normalizeAuthCode(raw: string): string {
  if (typeof raw !== "string") return "";
  let s = raw.trim().replace(/^[<"'`\s]+/, "").replace(/[>"'`\s]+$/, "").trim();
  if (!s) return "";

  const fromUrl = tryExtractFromUrl(s);
  if (fromUrl !== null) return fromUrl;

  const fromQuery = tryExtractFromQuery(s);
  if (fromQuery !== null) return fromQuery;

  s = s.split(/[\s]/)[0] ?? s;
  const amp = s.indexOf("&");
  if (amp >= 0) s = s.slice(0, amp);
  const hash = s.indexOf("#");
  if (hash >= 0) s = s.slice(0, hash);
  return s.trim();
}

function tryExtractFromUrl(s: string): string | null {
  if (!/^https?:\/\//i.test(s)) return null;
  try {
    const u = new URL(s);
    const code = u.searchParams.get("code");
    return code ? code.trim() : "";
  } catch {
    return null;
  }
}

function tryExtractFromQuery(s: string): string | null {
  if (!/(^|[?&])code=/.test(s)) return null;
  const q = s.startsWith("?") ? s.slice(1) : s;
  try {
    const params = new URLSearchParams(q);
    const code = params.get("code");
    if (code) return code.trim();
  } catch {
  }
  const m = s.match(/[?&]?code=([^&#\s]+)/);
  return m && m[1] ? decodeURIComponent(m[1]).trim() : "";
}

export function isLikelyAuthCode(value: string): boolean {
  const v = (value ?? "").trim();
  if (v.length < 8 || v.length > 512) return false;
  if (/\s/.test(v)) return false;
  return /^[A-Za-z0-9._~-]+$/.test(v);
}


export interface ManualInstructions {
  readonly lines: readonly string[];
  readonly authUrl: string;
}

export function buildManualInstructions(authUrl: string, reason?: string, tr: ManualTranslator = defaultTranslation): ManualInstructions {
  const why = (reason ?? "").trim();
  const lines: string[] = [];
  lines.push(tr("Login OpenRouter — modalita' manuale", "OpenRouter sign-in — manual mode"));
  if (why) {
    lines.push(tr("(callback automatico non disponibile: {reason})", "(automatic callback unavailable: {reason})", { reason: why }));
  } else {
    lines.push(tr("(callback automatico non disponibile: completiamo a mano)", "(automatic callback unavailable: complete sign-in manually)"));
  }
  lines.push("");
  lines.push(tr("1. Apri questo link nel browser (copialo se non e' cliccabile):", "1. Open this link in the browser (copy it if it is not clickable):"));
  lines.push(`   ${authUrl}`);
  lines.push("");
  lines.push(tr("2. Autorizza l'accesso su OpenRouter.", "2. Authorize access on OpenRouter."));
  lines.push(tr("3. Verrai rediretto a un indirizzo localhost che potrebbe non aprirsi: e' normale.", "3. You will be redirected to a localhost address that may not open: this is normal."));
  lines.push(tr("4. Copia il parametro `code` dalla barra degli indirizzi (oppure incolla l'intero URL).", "4. Copy the `code` parameter from the address bar (or paste the entire URL)."));
  lines.push(tr("5. Incollalo qui sotto e premi Invio.", "5. Paste it below and press Enter."));
  return { lines, authUrl };
}


export interface ManualFallbackIo {
  print(line: string): void;
  prompt(label: string): Promise<string | null>;
}

export interface ManualFallbackOptions {
  readonly translate?: ManualTranslator;
  readonly reason?: string;
  readonly maxAttempts?: number;
  readonly signal?: AbortSignal;
  readonly fetchImpl?: typeof fetch;
}

export interface ManualFallbackResult {
  readonly ok: boolean;
  readonly apiKey?: string;
  readonly error?: string;
  readonly attempts: number;
}

export async function runManualCodeFallback(
  io: ManualFallbackIo,
  flow: OAuthFlow,
  opts: ManualFallbackOptions = {},
): Promise<ManualFallbackResult> {
  const maxAttempts = Math.max(1, Math.floor(opts.maxAttempts ?? 3));

  const tr = opts.translate ?? defaultTranslation;
  const instructions = buildManualInstructions(flow.authUrl, opts.reason, tr);
  for (const line of instructions.lines) io.print(line);

  let attempts = 0;
  let lastError = "";
  while (attempts < maxAttempts) {
    const remaining = maxAttempts - attempts;
    const hint = attempts === 0 ? "" : tr(" (tentativi rimasti: {count})", " (attempts remaining: {count})", { count: remaining });
    const raw = await io.prompt(tr("Incolla il code{hint}", "Paste the code{hint}", { hint }));

    if (raw === null) {
      return { ok: false, error: "cancelled", attempts };
    }

    attempts += 1;

    const code = normalizeAuthCode(raw);
    if (!isLikelyAuthCode(code)) {
      lastError = tr("code non riconosciuto", "unrecognized code");
      if (attempts < maxAttempts) {
        io.print(tr("Input non valido: incolla il code (o l'intero URL del callback). Riprova.", "Invalid input: paste the code (or the entire callback URL). Try again."));
      }
      continue;
    }

    let result: ExchangeResult;
    try {
      result = await flow.complete(code, { signal: opts.signal, fetchImpl: opts.fetchImpl });
    } catch (err) {
      result = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    if (result.ok && result.apiKey) {
      io.print(tr("Autenticazione completata: API key ottenuta e salvata.", "Authentication complete: API key obtained and saved."));
      return { ok: true, apiKey: result.apiKey, attempts };
    }

    lastError = result.error ?? tr("scambio fallito", "exchange failed");
    if (attempts < maxAttempts) {
      io.print(tr("Scambio fallito: {error}. Verifica di aver copiato il code giusto e riprova.", "Exchange failed: {error}. Check that you copied the correct code and try again.", { error: lastError }));
    }
  }

  io.print(tr("Tentativi esauriti: login manuale non riuscito.", "No attempts left: manual sign-in failed."));
  return { ok: false, error: lastError || "exhausted", attempts };
}
