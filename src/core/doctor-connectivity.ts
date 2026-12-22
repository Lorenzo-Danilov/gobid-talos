import { applyStoredCredentials } from "./credentials.js";
import { buildConfig } from "./config.js";
import { defaultRegistry, resolveStartupModel, type ProviderRegistry } from "../providers/registry.js";
import type { DoctorCheck, DoctorReport, DoctorStatus } from "./doctor.js";
import type { Provider } from "./types.js";

export interface ConnectivityInput { readonly model?: string; readonly env: NodeJS.ProcessEnv; readonly timeoutMs?: number }

const rank: Record<DoctorStatus, number> = { ok: 0, warn: 1, fail: 2 };

export async function apiConnectivityCheck(input: ConnectivityInput, makeRegistry: (env: NodeJS.ProcessEnv) => ProviderRegistry = defaultRegistry): Promise<DoctorCheck> {
  const check = (status: DoctorStatus, detail: string): DoctorCheck => ({ id: "api", label: "connessione API", status, detail });
  let registry: ProviderRegistry;
  try { registry = makeRegistry(applyStoredCredentials(input.env)); } catch (error) { return check("warn", `non testata: ${(error as Error).message}`); }
  if (!registry.list().length) return check("warn", "non testata: nessun provider configurato");
  let model: string;
  try { model = resolveStartupModel(registry, input.model ?? buildConfig({ env: input.env }).model).model; } catch (error) { return check("warn", `non testata: ${(error as Error).message}`); }
  const resolved = registry.resolve(model)?.provider;
  if (!resolved) return check("warn", `non testata: nessun provider per ${model}`);
  let provider: Provider = resolved;
  for (let depth = 0; depth < 16; depth++) {
    const inner = (provider as { underlyingProvider?: () => Provider }).underlyingProvider?.();
    if (!inner || inner === provider) break;
    provider = inner;
  }
  if (!provider.listModels) return check("warn", `non testata: ${provider.id} non offre un controllo senza consumare token`);
  const started = Date.now();
  try {
    const models = await provider.listModels(AbortSignal.timeout(input.timeoutMs ?? 8_000), { force: true });
    if (models === undefined) return check("warn", `${provider.id}: nessuna risposta verificabile dall'elenco modelli`);
    return check("ok", `${provider.id} raggiungibile in ${Date.now() - started} ms (${models.length} modelli)`);
  } catch (error) {
    const message = (error as Error).name === "TimeoutError" ? "nessuna risposta entro il tempo limite" : (error as Error).message;
    return check("fail", `${provider.id} non raggiungibile: ${message.slice(0, 300)}`);
  }
}

export function withCheck(report: DoctorReport, check: DoctorCheck): DoctorReport {
  const checks = [...report.checks, check];
  return { ...report, checks, status: checks.reduce<DoctorStatus>((acc, item) => rank[item.status] > rank[acc] ? item.status : acc, "ok") };
}
