import { applyStoredCredentials } from "./credentials.js";
import { buildConfig } from "./config.js";
import { defaultRegistry, resolveStartupModel, type ProviderRegistry } from "../providers/registry.js";
import type { DoctorCheck, DoctorReport, DoctorStatus } from "./doctor.js";
import type { Provider } from "./types.js";
import { inItalian, type Translator } from "./translator.js";

export interface ConnectivityInput { readonly model?: string; readonly env: NodeJS.ProcessEnv; readonly timeoutMs?: number }

const rank: Record<DoctorStatus, number> = { ok: 0, warn: 1, fail: 2 };

export async function apiConnectivityCheck(input: ConnectivityInput, makeRegistry: (env: NodeJS.ProcessEnv) => ProviderRegistry = defaultRegistry, tr: Translator = inItalian): Promise<DoctorCheck> {
  const check = (status: DoctorStatus, detail: string): DoctorCheck => ({ id: "api", label: tr("connessione", "connection"), status, detail });
  let registry: ProviderRegistry;
  try { registry = makeRegistry(applyStoredCredentials(input.env)); } catch (error) { return check("warn", tr("non provata: {reason}", "not tested: {reason}", { reason: (error as Error).message })); }
  if (!registry.list().length) return check("warn", tr("non provata: nessun account collegato", "not tested: no account connected"));
  let model: string;
  try { model = resolveStartupModel(registry, input.model ?? buildConfig({ env: input.env }).model).model; } catch (error) { return check("warn", tr("non provata: {reason}", "not tested: {reason}", { reason: (error as Error).message })); }
  const resolved = registry.resolve(model)?.provider;
  if (!resolved) return check("warn", tr("non provata: nessun account per {name}", "not tested: no account for {name}", { name: model }));
  let provider: Provider = resolved;
  for (let depth = 0; depth < 16; depth++) {
    const inner = (provider as { underlyingProvider?: () => Provider }).underlyingProvider?.();
    if (!inner || inner === provider) break;
    provider = inner;
  }
  if (!provider.listModels) return check("warn", tr("non provata: con {name} il controllo consumerebbe token", "not tested: with {name} the check would use tokens", { name: provider.id }));
  const started = Date.now();
  try {
    const models = await provider.listModels(AbortSignal.timeout(input.timeoutMs ?? 8_000), { force: true });
    if (models === undefined) return check("warn", tr("{name} non ha risposto con i suoi modelli", "{name} did not answer with its models", { name: provider.id }));
    return check("ok", tr("{name} risponde in {ms} ms, {count} modelli", "{name} answers in {ms} ms, {count} models", { name: provider.id, ms: Date.now() - started, count: models.length }));
  } catch (error) {
    const message = (error as Error).name === "TimeoutError" ? tr("nessuna risposta in tempo", "no answer in time") : (error as Error).message;
    return check("fail", tr("{name} non risponde: {reason}", "{name} does not answer: {reason}", { name: provider.id, reason: message.slice(0, 300) }));
  }
}

export function withCheck(report: DoctorReport, check: DoctorCheck): DoctorReport {
  const checks = [...report.checks, check];
  return { ...report, checks, status: checks.reduce<DoctorStatus>((acc, item) => rank[item.status] > rank[acc] ? item.status : acc, "ok") };
}
