import { managedPolicy } from "./managed-policy.js";
import { TALOS_VERSION } from "./version.js";

export type OtlpAttributes = Readonly<Record<string, string | number | undefined>>;
export interface OtlpTarget { readonly url: string; readonly headers: Readonly<Record<string, string>>; readonly resource: OtlpAttributes }

const EXPORT_TIMEOUT_MS = 5000;
const pending = new Set<Promise<unknown>>();

function pairs(text: string | undefined): Record<string, string> {
  return Object.fromEntries((text ?? "").split(",").flatMap(item => {
    const at = item.indexOf("=");
    if (at < 1) return [];
    const raw = item.slice(at + 1).trim();
    try { return [[item.slice(0, at).trim(), decodeURIComponent(raw)]]; } catch { return [[item.slice(0, at).trim(), raw]]; }
  }));
}

export function otlpTarget(env: NodeJS.ProcessEnv, signal: "traces" | "metrics"): OtlpTarget | undefined {
  const managed = managedPolicy(env).telemetryEndpoint, own = `OTEL_EXPORTER_OTLP_${signal.toUpperCase()}`;
  if (!managed && !/^(1|true|yes|on)$/i.test(env["TALOS_OTEL"] ?? "")) return undefined;
  const base = managed ?? env["OTEL_EXPORTER_OTLP_ENDPOINT"] ?? "http://localhost:4318";
  return { url: !managed && env[`${own}_ENDPOINT`] || base.replace(/\/+$/, "") + `/v1/${signal}`,
    headers: { ...pairs(env["OTEL_EXPORTER_OTLP_HEADERS"]), ...pairs(env[`${own}_HEADERS`]) },
    resource: { ...pairs(env["OTEL_RESOURCE_ATTRIBUTES"]), "service.name": env["OTEL_SERVICE_NAME"] || "talos", "service.version": TALOS_VERSION } };
}

export const otlpAttributes = (values: OtlpAttributes) => Object.entries(values).flatMap(([key, value]) => value === undefined ? []
  : [{ key, value: typeof value === "string" ? { stringValue: value } : Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value } }]);

export function sendOtlp(target: OtlpTarget, payload: Readonly<Record<string, unknown>>): void {
  const body = JSON.stringify(payload);
  const request = Promise.resolve().then(() => fetch(target.url, { method: "POST", body, redirect: "error", signal: AbortSignal.timeout(EXPORT_TIMEOUT_MS),
    headers: { ...target.headers, "content-type": "application/json" } })).then(response => response.body?.cancel()).catch(() => {});
  pending.add(request); void request.finally(() => pending.delete(request));
}

export async function flushOtlp(waitMs = 2000): Promise<void> {
  if (!pending.size) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.allSettled([...pending]), new Promise(resolve => { timer = setTimeout(resolve, waitMs); })]);
  clearTimeout(timer);
}
