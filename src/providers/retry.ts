import type { CompletionRequest, ModelTurn, PlanLimits, Provider } from "../core/types.js";
import { sleepWatch, type SleepSpan, type SleepWatch } from "../core/sleep-watch.js";
import { LOCAL_PROVIDER_IDS } from "./catalog.js";
import { MAX_RETRY_AFTER_MS } from "./retry-after.js";
import { streamWatchdog } from "./stream-watchdog.js";
import { cleanProviderText, providerResetAt } from "./provider-reset.js";
import { quotaLimitsFromError, quotaResetAt, rejectedQuotaWindows } from "./quota-limits.js";


export interface RetryConfig {
  readonly autoResumeSession?: boolean;
  readonly maxRetries: number;
  readonly baseDelayMs: number;
  readonly streamIdleTimeoutMs?: number;
  readonly firstTokenTimeoutMs?: number;
  readonly streamMaxRetries?: number;
  readonly timeoutMs: number;
  readonly networkMaxRetries?: number;
  readonly networkRetryDelayMs?: number;
  readonly overloadMaxAttempts?: number;
  readonly overloadBaseDelayMs?: number;
  readonly overloadMaxDelayMs?: number;
  readonly wakeGraceMs?: number;
}

const MAX_SLEEP_RESUMES = 3;
const FAILOVER_ATTEMPTS = 3;
const FAILOVER_MAX_WAIT_MS = 15_000;
const NETWORK_RETRIES_AFTER_SLEEP = 30;

export const DEFAULT_RETRY: RetryConfig = {
  maxRetries: 2,
  baseDelayMs: 500,
  timeoutMs: 0,
  streamIdleTimeoutMs: 120_000,
  firstTokenTimeoutMs: 600_000,
  streamMaxRetries: 10,
  networkMaxRetries: 10,
  networkRetryDelayMs: 2000,
  overloadMaxAttempts: 10,
  overloadBaseDelayMs: 3000,
  overloadMaxDelayMs: 60000,
  wakeGraceMs: 10_000,
};

function intEnv(env: NodeJS.ProcessEnv, key: string): number | undefined {
  const n = Number(env[key]);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export function retryConfigFromEnv(env: NodeJS.ProcessEnv): RetryConfig {
  return {
    maxRetries: intEnv(env, "TALOS_PROVIDER_MAX_RETRIES") ?? DEFAULT_RETRY.maxRetries,
    baseDelayMs: intEnv(env, "TALOS_PROVIDER_RETRY_BASE_MS") ?? DEFAULT_RETRY.baseDelayMs,
    timeoutMs: intEnv(env, "TALOS_PROVIDER_TIMEOUT_MS") ?? DEFAULT_RETRY.timeoutMs,
    streamIdleTimeoutMs: intEnv(env, "TALOS_PROVIDER_STREAM_IDLE_MS") ?? DEFAULT_RETRY.streamIdleTimeoutMs,
    firstTokenTimeoutMs: intEnv(env, "TALOS_PROVIDER_FIRST_TOKEN_MS") ?? DEFAULT_RETRY.firstTokenTimeoutMs,
    streamMaxRetries: intEnv(env, "TALOS_PROVIDER_STREAM_MAX_RETRIES") ?? DEFAULT_RETRY.streamMaxRetries,
    networkMaxRetries: intEnv(env, "TALOS_PROVIDER_NETWORK_MAX_RETRIES") ?? DEFAULT_RETRY.networkMaxRetries,
    networkRetryDelayMs: intEnv(env, "TALOS_PROVIDER_NETWORK_RETRY_MS") ?? DEFAULT_RETRY.networkRetryDelayMs,
    overloadMaxAttempts: intEnv(env, "TALOS_PROVIDER_OVERLOAD_MAX_ATTEMPTS") ?? DEFAULT_RETRY.overloadMaxAttempts,
    overloadBaseDelayMs: intEnv(env, "TALOS_PROVIDER_OVERLOAD_BASE_MS") ?? DEFAULT_RETRY.overloadBaseDelayMs,
    overloadMaxDelayMs: intEnv(env, "TALOS_PROVIDER_OVERLOAD_MAX_DELAY_MS") ?? DEFAULT_RETRY.overloadMaxDelayMs,
  };
}

export function isNetworkError(text: string): boolean {
  return /\b(timeout|timed out|econnreset|etimedout|enotfound|econnrefused|eai_again|epipe|socket hang up|fetch failed|network error|connection (?:reset|refused|closed|timed out))\b/i.test(text);
}

function isConnectionLoss(text: string): boolean {
  return isNetworkError(text) || /errore di rete|eof prematuro|\bterminated\b|other side closed|\baborted\b/i.test(text);
}

export function isUpstreamRouterError(text: string): boolean {
  return /errore upstream temporaneo|upstream (?:error|failure)|provider returned error/i.test(text);
}

export function isTransientError(text: string): boolean {
  if (/(?:\(|\bhttp\s+|["']?(?:status|statuscode|code)["']?\s*[:=]\s*)(408|409|425|429|5\d\d)\b/i.test(text)) return true;
  if (isUpstreamRouterError(text)) return true;
  return isNetworkError(text);
}

export function isOverloadError(text: string): boolean {
  const t = text.toLowerCase();
  if (/(?:\(|\bhttp\s+|["']?(?:status|statuscode|code)["']?\s*[:=]\s*)529\b/i.test(text)) return true;
  return (
    /overload(?:ed|ing)?|overloaded_error/.test(t) ||
    /model (?:is )?(?:busy|at capacity|unavailable)/.test(t) ||
    /(?:server|provider|service) (?:is )?(?:busy|overloaded|at capacity)/.test(t) ||
    /capacity (?:is )?(?:exhausted|unavailable|temporarily unavailable)/.test(t) ||
    /high demand|temporarily unavailable/.test(t) ||
    /(?:502|503|504).*(?:service unavailable|upstream|capacity|overload|busy)/.test(t)
  );
}

export function retryAfterMs(text: string): number | undefined {
  const ms = text.match(/(?:retry[_\s-]*after[_\s-]*ms|retryafterms)["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)/i);
  if (ms) return Math.max(0, Math.round(Number(ms[1])));
  const seconds = text.match(/(?:retry[_\s-]*after|try again in)\s*["']?\s*(\d+(?:\.\d+)?)\s*(?:s|sec|secondi?|seconds?)\b/i);
  if (seconds) return Math.max(0, Math.round(Number(seconds[1]) * 1000));
  return undefined;
}

const QUOTA_HEAD = "Limite raggiunto";

export function isQuotaError(text: string): boolean {
  const t = cleanProviderText(text).toLowerCase();
  if (/\(402\)/.test(text)) return true;
  return (
    /insufficient[_\s-]*quota/.test(t) ||
    /insufficient[_\s-]*credits?/.test(t) ||
    /credit balance is too low/.test(t) ||
    /not enough credits|out of credits|no credits/.test(t) ||
    /\bquota\b.*(exceed|reach|exhaust)|(?:exceed|reach|exhaust).*\bquota\b/.test(t) ||
    /usage[_\s-]*limit/.test(t) ||
    /\b(monthly|daily|weekly|session)[_\s-]*limit/.test(t) ||
    (!/rate[_\s-]*limit|per[_\s-]*minute|requests per|tokens per/.test(t)
      && /limit reached|reached your .*limit|you(?:'ve| have)? (?:reached|hit) .*limit/.test(t)) ||
    /upgrade your plan|upgrade to (?:a )?paid|billing (?:hard|limit)|payment required/.test(t) ||
    /plan[_\s-]*limit|subscription.*(?:limit|expired|inactive)/.test(t)
  );
}

export function quotaExhausted(text: string): boolean {
  return text.startsWith(QUOTA_HEAD + ".") || isQuotaError(text);
}

export function quotaMessage(providerId: string, original: string, limits?: PlanLimits): string {
  const detail = cleanProviderText(original).replace(/\s+/g, " ").trim().slice(0, 400);
  const head = QUOTA_HEAD;
  const resetAt = quotaResetAt(limits) ?? providerResetAt(original);
  const reset = resetAt ? ` Reset: ${new Date(resetAt).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" })} (${new Date(resetAt).toISOString()}).` : "";
  const subscription = providerId === "anthropic" && limits?.windows.some(w => w.id === "5h" || w.id === "7d" || w.id === "unified");
  const body = ((): string => {
    switch (subscription ? "claude-code" : providerId) {
      case "claude-code":
        return "quota dell'abbonamento Claude (Pro/Max) esaurita. Attendi il reset della finestra, oppure passa a una API key con `/model anthropic/...` (ANTHROPIC_API_KEY) o a un altro modello con /models.";
      case "anthropic":
        return "quota o credito Anthropic esaurito. Controlla il credito su console.anthropic.com, oppure cambia provider/modello con /models.";
      case "chatgpt":
        return "quota dell'abbonamento ChatGPT (Plus/Pro) esaurita. Attendi il reset, oppure usa una API key con `/model openai/...` (OPENAI_API_KEY) o un altro modello con /models.";
      case "openai":
        return "quota OpenAI esaurita (insufficient_quota). Verifica il billing su platform.openai.com, oppure cambia provider/modello con /models.";
      case "openrouter":
        return "crediti OpenRouter insufficienti o limite raggiunto. Ricarica su openrouter.ai/credits, oppure scegli un altro modello con /models.";
      default:
        return `limite/quota del provider ${providerId} raggiunto. Attendi il reset oppure cambia modello con /models.`;
    }
  })();
  return `${head}.${reset} ${body}\n(dettaglio provider: ${detail})`;
}

function isAbort(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || /abort/i.test(err.message));
}

function isNetworkThrow(err: unknown): boolean {
  return err instanceof Error && isNetworkError(`${err.name} ${err.message}`);
}

function withTimeout(outer: AbortSignal, timeoutMs: number): {
  signal: AbortSignal;
  timedOut: () => boolean;
  cleanup: () => void;
} {
  if (!timeoutMs || timeoutMs <= 0) return { signal: outer, timedOut: () => false, cleanup: () => {} };
  const ac = new AbortController();
  let fired = false;
  const onAbort = (): void => ac.abort();
  if (outer.aborted) ac.abort();
  else outer.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => {
    fired = true;
    ac.abort();
  }, timeoutMs);
  return {
    signal: ac.signal,
    timedOut: () => fired,
    cleanup: () => {
      clearTimeout(timer);
      outer.removeEventListener("abort", onAbort);
    },
  };
}

function retryDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const finish = (): void => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}

async function delayWithCountdown(
  ms: number,
  signal: AbortSignal,
  onTick: (seconds: number) => void,
): Promise<void> {
  const deadline = Date.now() + Math.max(0, ms);
  let previous = -1;
  while (!signal.aborted) {
    const remainingMs = Math.max(0, deadline - Date.now());
    if (remainingMs <= 0) return;
    const seconds = Math.max(1, Math.ceil(remainingMs / 1000));
    if (seconds !== previous) {
      previous = seconds;
      onTick(seconds);
    }
    await retryDelay(Math.min(1000, remainingMs), signal);
  }
}

export class RetryProvider implements Provider {
  constructor(private readonly inner: Provider, private readonly cfg: RetryConfig, private readonly watch: SleepWatch = sleepWatch) {}
  underlyingProvider(): Provider { return this.inner; }
  get listModels():Provider["listModels"]{return this.inner.listModels?.bind(this.inner);}
  get modelsSource():Provider["modelsSource"]{return this.inner.modelsSource;}
  get countTokens(): Provider["countTokens"] { return this.inner.countTokens?.bind(this.inner); }
  get tokenCountFormat(): Provider["tokenCountFormat"] { return this.inner.tokenCountFormat; }

  get id(): string {
    return this.inner.id;
  }
  get label(): string | undefined {
    return this.inner.label;
  }
  get models(): readonly string[] {
    return this.inner.models;
  }
  get modelLabels(): Provider["modelLabels"] {
    return this.inner.modelLabels;
  }
  get supportsFastMode(): boolean { return this.inner.supportsFastMode === true; }

  private get netMax(): number {
    return this.cfg.networkMaxRetries ?? 0;
  }
  private get netDelay(): number {
    return this.cfg.networkRetryDelayMs ?? DEFAULT_RETRY.networkRetryDelayMs ?? 2000;
  }
  private get overloadMaxAttempts(): number {
    return Math.max(1, this.cfg.overloadMaxAttempts ?? DEFAULT_RETRY.overloadMaxAttempts ?? 10);
  }
  private overloadDelay(retryNumber: number, providerText: string): number {
    const requested = retryAfterMs(providerText);
    if (requested !== undefined) return requested;
    const base = this.cfg.overloadBaseDelayMs ?? DEFAULT_RETRY.overloadBaseDelayMs ?? 3000;
    const cap = this.cfg.overloadMaxDelayMs ?? DEFAULT_RETRY.overloadMaxDelayMs ?? 60000;
    return Math.min(cap, base * 2 ** Math.max(0, retryNumber - 1));
  }

  private overloadAttempts(req: CompletionRequest): number {
    return req.failover ? Math.min(FAILOVER_ATTEMPTS, this.overloadMaxAttempts) : this.overloadMaxAttempts;
  }

  private retriesOverload(req: CompletionRequest, attempt: number, providerText: string): boolean {
    return isOverloadError(providerText) && attempt < this.overloadAttempts(req)
      && !(req.failover && this.overloadDelay(attempt, providerText) > FAILOVER_MAX_WAIT_MS);
  }

  private async waitForOverload(req: CompletionRequest, nextAttempt: number, providerText: string): Promise<void> {
    const waitMs = this.overloadDelay(nextAttempt - 1, providerText);
    await delayWithCountdown(waitMs, req.signal, (seconds) => {
      req.onActivity?.(`Modello sovraccarico · nuovo tentativo (${nextAttempt}/${this.overloadAttempts(req)}) · ${seconds}s`);
    });
  }

  private async waitForSessionReset(req: CompletionRequest, limits?: PlanLimits): Promise<CompletionRequest | undefined> {
    if (this.cfg.autoResumeSession === false || req.failover) return undefined;
    const rejected = rejectedQuotaWindows(limits);
    const resetAt = quotaResetAt(limits);
    const session = rejected.find(w => w.id === "5h");
    if (!session || rejected.some(w => w.id !== "5h" && w.id !== "unified") || resetAt === undefined || resetAt <= Date.now()) return undefined;
    if (req.signal.aborted) return req;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const time = new Date(resetAt).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", timeZone: zone });
    req.onActivity?.(`Limite sessione di 5 ore raggiunto · reset alle ${time} (${zone}) · riprendo automaticamente al reset · Esc per annullare`);
    const resumed = await req.onLimitWait?.().catch(() => undefined);
    while (!req.signal.aborted && Date.now() < resetAt) {
      await retryDelay(Math.min(60_000, resetAt - Date.now()), req.signal);
    }
    if (req.signal.aborted) return req;
    const notice = await resumed?.().catch(() => "");
    req.onActivity?.("Limite sessione reimpostato · riprendo automaticamente il lavoro");
    return notice ? { ...req, turnContext: [req.turnContext, notice].filter(Boolean).join("\n\n") } : req;
  }

  private sleptDuring(started: number): SleepSpan | undefined {
    this.watch.check();
    return this.watch.since(started).at(-1);
  }

  private watchWake(req: CompletionRequest, stream: ReturnType<typeof streamWatchdog>): () => void {
    const grace = this.cfg.wakeGraceMs ?? DEFAULT_RETRY.wakeGraceMs!;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const release = this.watch.onWake(span => {
      req.onSleep?.(span);
      if (LOCAL_PROVIDER_IDS.has(this.id)) return;
      const woke = Date.now();
      clearTimeout(timer);
      timer = setTimeout(() => { if (stream.touchedAt() <= woke + grace / 10) stream.drop(); }, grace);
    });
    return () => { clearTimeout(timer); release(); };
  }

  async complete(req: CompletionRequest): Promise<ModelTurn> {
    this.watch.start();
    let sleepAttempt = 0;
    let netAttempt = 0;
    let httpAttempt = 0;
    let streamAttempt = 0;
    let genAttempt = 0;
    let attempt = 1;
    let recoveringFromOverload = false;
    for (;;) {
      if (req.signal.aborted) return { text: "Richiesta interrotta", toolCalls: [], stopReason: "error" };
      const tm = withTimeout(req.signal, this.cfg.timeoutMs);
      const stream = streamWatchdog(tm.signal, this.cfg.streamIdleTimeoutMs ?? DEFAULT_RETRY.streamIdleTimeoutMs!, this.cfg.firstTokenTimeoutMs ?? DEFAULT_RETRY.firstTokenTimeoutMs!);
      let delivered = false;
      let active = true;
      const started = Date.now();
      httpAttempt++;
      req.onTransport?.({ phase: "attempt", attempt: httpAttempt });
      const waiting = (): void => {
        if (!active || delivered || stream.signal.aborted) return;
        req.onActivity?.(`Attesa token${httpAttempt > 1 ? ` · tentativo ${httpAttempt}` : ""}`);
      };
      const waitTimer = setInterval(waiting, 5000);
      const releaseWake = this.watchWake(req, stream);
      const netMax = sleepAttempt && this.netMax ? Math.max(this.netMax, NETWORK_RETRIES_AFTER_SLEEP) : this.netMax;
      const afterSleep = async (suspended: SleepSpan, partial?: ModelTurn): Promise<ModelTurn | undefined> => {
        if (delivered) return { ...partial, text: "La connessione si e' chiusa durante la sospensione del computer. Output parziale conservato: invia un messaggio per continuare.",
          toolCalls: [], stopReason: "error", suspended };
        if (sleepAttempt >= MAX_SLEEP_RESUMES) return { text: "Il computer si e' sospeso piu' volte durante la stessa richiesta: mi fermo per non ripeterla ancora. Invia un messaggio per continuare.",
          toolCalls: [], stopReason: "error" };
        sleepAttempt += 1; netAttempt = 0; streamAttempt = 0;
        await retryDelay(this.netDelay, req.signal);
        return undefined;
      };
      try {
        const result = await stream.run(() => this.inner.complete({
          ...req, signal: stream.signal,
          onTransport: event => {
            if (!active || stream.signal.aborted) return;
            if (event.phase === "connected" || event.phase === "data") { stream.touch(); }
            req.onTransport?.({ ...event, attempt: httpAttempt });
          },
          onToolReady: call => {
            if (!active || stream.signal.aborted) return;
            stream.output(); delivered = true;
            req.onToolReady?.(call);
          },
          ...{ onDelta: (chunk: string): void => {
            if (!active || stream.signal.aborted) return;
            if (chunk) { stream.output(); delivered = true; }
            req.onDelta?.(chunk);
          } },
          ...{ onToolDelta: (event: Parameters<NonNullable<CompletionRequest["onToolDelta"]>>[0]): void => {
            if (!active || stream.signal.aborted) return;
            stream.output(); delivered = true;
            req.onToolDelta?.(event);
          } },
          ...{ onReasoning: (chunk: string): void => {
            if (!active || stream.signal.aborted) return;
            if (chunk) { stream.output(); delivered = true; }
            req.onReasoning?.(chunk);
          } },
          ...(req.onActivity ? { onActivity: (label: string): void => {
            if (active && !stream.signal.aborted) {
              if (!delivered && /^(?:ragiono|thinking|ragionamento in corso)(?:…|\.{3})?$/i.test(label)) waiting();
              else req.onActivity!(label);
            }
          } } : {}),
        }));
        active = false;
        stream.cleanup();
        tm.cleanup();
        if (result.stopReason === "error") {
          if (isQuotaError(result.text) || rejectedQuotaWindows(result.limits).length > 0) {
            const limits = quotaLimitsFromError(this.id, result.text, result.limits);
            const resumed = delivered ? undefined : await this.waitForSessionReset(req, limits);
            if (resumed) { req = resumed; continue; }
            return { ...result, toolCalls: [], text: quotaMessage(this.id, result.text, limits), ...(limits ? { limits } : {}) };
          }
          const suspended = !req.signal.aborted && isConnectionLoss(result.text) ? this.sleptDuring(started) : undefined;
          if (suspended) {
            const stopped = await afterSleep(suspended, result);
            if (stopped) return stopped;
            continue;
          }
          if (delivered) return result;
          const asked = result.retryAfterMs, waitText = asked === undefined ? result.text : `${result.text}\nretry_after_ms: ${asked}`;
          if (asked !== undefined && asked > (req.failover ? FAILOVER_MAX_WAIT_MS : MAX_RETRY_AFTER_MS)) return result;
          if (!req.signal.aborted && this.retriesOverload(req, attempt, waitText)) {
            const nextAttempt = attempt + 1;
            recoveringFromOverload = true;
            tm.cleanup();
            await this.waitForOverload(req, nextAttempt, waitText);
            attempt = nextAttempt;
            continue;
          }
          if (isNetworkError(result.text) && netAttempt < netMax && !req.signal.aborted) {
            netAttempt += 1;
            req.onActivity?.(`connessione fallita, riprovo (${netAttempt}/${netMax})…`);
            await retryDelay(this.netDelay, req.signal);
            continue;
          }
          if (isTransientError(result.text) && genAttempt < this.cfg.maxRetries && !req.signal.aborted && !(req.failover && isOverloadError(result.text))) {
            genAttempt += 1;
            req.onActivity?.(isUpstreamRouterError(result.text)
              ? `il modello a monte ha fallito, riprovo (${genAttempt}/${this.cfg.maxRetries})…`
              : asked ? `il servizio chiede di aspettare ${Math.ceil(asked / 1000)}s, poi riprovo (${genAttempt}/${this.cfg.maxRetries})…` : `errore temporaneo, riprovo (${genAttempt}/${this.cfg.maxRetries})…`);
            await retryDelay(Math.max(asked ?? 0, this.backoff(genAttempt)), req.signal);
            continue;
          }
        }
        if (recoveringFromOverload && result.stopReason !== "error") {
          req.onActivity?.("Modello disponibile · riprendo il lavoro");
        }
        return result;
      } catch (err) {
        active = false;
        stream.cleanup();
        tm.cleanup();
        const userAbort = req.signal.aborted;
        const thrownText = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        if (!userAbort && isQuotaError(thrownText)) {
          const limits = quotaLimitsFromError(this.id, thrownText);
          const resumed = delivered ? undefined : await this.waitForSessionReset(req, limits);
          if (resumed) { req = resumed; continue; }
          return { text: quotaMessage(this.id, thrownText, limits), toolCalls: [], stopReason: "error", ...(limits ? { limits } : {}) };
        }
        const suspended = !userAbort && !isOverloadError(thrownText) ? this.sleptDuring(started) : undefined;
        if (suspended) {
          const stopped = await afterSleep(suspended);
          if (stopped) return stopped;
          continue;
        }
        if (!userAbort && stream.firstTokenTimedOut()) return {
          text: "Il provider non ha restituito il primo token entro il limite di attesa. La richiesta non viene riavviata automaticamente: verifica lo stato del provider o scegli un altro modello.",
          toolCalls: [], stopReason: "error",
        };
        if (stream.stalled()) {
          if (!userAbort && !delivered && streamAttempt < (this.cfg.streamMaxRetries ?? DEFAULT_RETRY.streamMaxRetries!)) {
            streamAttempt++;
            req.onActivity?.(`Stream senza dati · riconnessione (${streamAttempt}/${this.cfg.streamMaxRetries ?? DEFAULT_RETRY.streamMaxRetries!})…`);
            await retryDelay(this.netDelay, req.signal);
            continue;
          }
          if (!userAbort) return { text: delivered
            ? "Streaming interrotto per inattivita'. Output parziale conservato; nessun tentativo ripetuto dopo l'output per evitare duplicazioni. Invia un messaggio per continuare."
            : "Streaming senza dati: tentativi di riconnessione esauriti. Riprova o cambia provider.", toolCalls: [], stopReason: "error" };
        }
        if (delivered) throw err;
        if (!userAbort && !isQuotaError(thrownText) && this.retriesOverload(req, attempt, thrownText)) {
          const nextAttempt = attempt + 1;
          recoveringFromOverload = true;
          tm.cleanup();
          await this.waitForOverload(req, nextAttempt, thrownText);
          attempt = nextAttempt;
          continue;
        }
        if (!userAbort && (tm.timedOut() || isNetworkThrow(err)) && netAttempt < netMax) {
          netAttempt += 1;
          req.onActivity?.(`connessione fallita, riprovo (${netAttempt}/${netMax})…`);
          await retryDelay(this.netDelay, req.signal);
          continue;
        }
        if (!userAbort && !isAbort(err) && isTransientError(thrownText) && genAttempt < this.cfg.maxRetries && !(req.failover && isOverloadError(thrownText))) {
          genAttempt += 1;
          await retryDelay(this.backoff(genAttempt), req.signal);
          continue;
        }
        throw err;
      } finally {
        clearInterval(waitTimer);
        releaseWake();
        active = false;
        stream.cleanup();
        tm.cleanup();
      }
    }
  }

  private backoff(attempt: number): number {
    const exp = this.cfg.baseDelayMs * 2 ** (attempt - 1);
    return Math.round(exp * (0.5 + Math.random() * 0.5));
  }
}

export function withRetry(provider: Provider, cfg: RetryConfig): Provider {
  const disabled = cfg.maxRetries <= 0 && cfg.timeoutMs <= 0 && (cfg.networkMaxRetries ?? 0) <= 0;
  return new RetryProvider(provider, disabled && cfg.overloadMaxAttempts === undefined ? { ...cfg, overloadMaxAttempts: 1 } : cfg);
}
