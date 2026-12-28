import { errorText } from "../core/values.js";
import { boundedResponseText } from "../core/bounded-response.js";
import type { ToolContext } from "../core/types.js";
import { hookToolContext } from "../hooks/tool-context.js";
import { nodeHttpRequest } from "./http-node-transport.js";
import { authorizeUnixSocket } from "./http-unix-socket.js";
import { httpAuthorizationVault } from "./http-authorization.js";
import { sandboxPolicy } from "../core/sandbox.js";
import { deniedDomain, filtersNetwork, proxyRules } from "../core/denied-domains.js";
import { normalizeSandboxNetworkRules, resolveSandboxNetworkAddress } from "../core/sandbox-network-policy.js";

export async function structuredHttpRequest(input: Record<string, unknown>, ctx: ToolContext, transport = nodeHttpRequest, maxResponseBytes=64000) {
  const secrets = new Set<string>();
  const redact = (value: string) => { for (const secret of secrets) value = value.split(secret).join("[REDACTED]"); return value; };
  try {
  if(!Number.isSafeInteger(maxResponseBytes)||maxResponseBytes<1||maxResponseBytes>8388608)throw new Error("Limite risposta HTTP non valido");
  let url = new URL(String(input.url));
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error("URL HTTP non valida o con credenziali incorporate");
  let method = String(input.method ?? "GET").toUpperCase();
  if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(method)) throw new Error("Metodo HTTP non supportato");
  if (input.body !== undefined && typeof input.body !== "string") throw new Error("Il body HTTP deve essere testo");
  let body = input.body as string | undefined;
  if (body !== undefined && (["GET", "HEAD"].includes(method) || Buffer.byteLength(body) > 1024 * 1024)) throw new Error("Body HTTP non valido o troppo grande");
  const raw = input.headers;
  if (raw !== undefined && (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.values(raw).some(value => typeof value !== "string"))) throw new Error("Header HTTP non validi");
  let headers = new Headers(raw as Record<string, string> | undefined);
  if ([...headers].some(([name, value]) => ["host", "content-length", "connection", "transfer-encoding", "proxy-authorization"].includes(name) || value.length > 16000) || [...headers].length > 64) throw new Error("Header HTTP non consentiti o troppo grandi");
  const timeout = Number(input.timeout_ms ?? 20000);
  if (!Number.isFinite(timeout) || timeout < 1 || timeout > 3600000) throw new Error("Timeout HTTP non valido");
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(timeout)]), bound = { ...ctx, signal };
  if (input.auth !== undefined && (typeof input.auth !== "string" || !input.auth || input.auth.length > 512)) throw new Error("Handle HTTP non valido");
  const vault = httpAuthorizationVault(ctx.tools);
  if (input.auth !== undefined && !vault) throw new Error("Autorizzazione HTTP non disponibile nell’host");
  if (input.auth !== undefined) vault!.validate(input.auth, url, bound);
  const socket = input.socketPath === undefined ? undefined : await authorizeUnixSocket(input.socketPath, bound, url, method);
  if (input.auth !== undefined || !["GET", "HEAD", "OPTIONS"].includes(method)) {
    if (!await ctx.confirm("web_fetch", `${method} ${url.href}\nBody: ${Buffer.byteLength(body ?? "")} byte${input.auth ? "\nAutenticazione della sessione" : ""}`, signal)) throw new Error("Richiesta HTTP non autorizzata");
    signal.throwIfAborted();
    hookToolContext.getStore()?.revalidatePermissionCall?.();
    ctx.guardToolCall?.({ type: "tool_call", id: "http-mutation", name: "web_fetch", input });
  }
  for (let redirects = 0; ; redirects++) {
    signal.throwIfAborted(); await socket?.revalidate();
    if (!socket && deniedDomain(sandboxPolicy(ctx.env).deniedDomains, url.hostname.replace(/^\[|\]$/g, ""))) throw new Error("Sito vietato dalle regole di rete: " + url.hostname);
    const outgoing = new Headers(headers);
    let address: string | undefined;
    if (input.auth !== undefined) {
      const policy = sandboxPolicy(ctx.env);
      if (policy.enabled && !policy.network) throw new Error("Rete autenticata negata dalla sandbox");
      if (policy.enabled && filtersNetwork(policy)) address = await resolveSandboxNetworkAddress(normalizeSandboxNetworkRules(proxyRules(policy, [])), url.hostname, Number(url.port || 443), undefined, signal);
      const credential = await vault!.credential(input.auth, url, bound);
      secrets.add(credential.secret);
      outgoing.delete("authorization"); outgoing.delete("x-api-key");
      outgoing.set(credential.kind === "bearer" ? "authorization" : "x-api-key", credential.kind === "bearer" ? "Bearer " + credential.secret : credential.secret);
    }
    const response = socket || input.auth !== undefined
      ? await transport(url, { method, headers: outgoing, body, signal, socketPath: socket?.path, address,maxResponseBytes })
      : await fetch(url, { method, headers: outgoing, body, signal, redirect: "manual" });
    const location = response.headers.get("location");
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) {
      return { ok: response.ok, status: response.status, statusText: redact(response.statusText), url: redact(response.url),
        headers: Object.fromEntries([...response.headers].map(([key, value]) => [key, redact(value)])), text: redact(await boundedResponseText(response, maxResponseBytes)) };
    }
    await response.body?.cancel();
    if (redirects >= 5) throw new Error("Troppi redirect HTTP");
    const next = new URL(location, url);
    if (!/^https?:$/.test(next.protocol) || next.username || next.password) throw new Error("Redirect HTTP non valido");
    if (input.auth !== undefined && next.origin !== url.origin) throw new Error("Redirect autenticato verso un’altra origine rifiutato");
    ctx.guardToolCall?.({ type: "tool_call", id: "http-redirect", name: "web_fetch", input: { ...input, url: next.href, method } });
    const decision = ctx.permissionDecision?.({ type: "tool_call", id: "http-redirect", name: "web_fetch", input: { ...input, url: next.href, method } });
    if (decision === "deny") throw new Error("Redirect HTTP negato dai permessi");
    if (decision === "ask" || next.origin !== url.origin && !["GET", "HEAD", "OPTIONS"].includes(method)) {
      if (!await ctx.confirm("permission_rule_ask", `Redirect HTTP ${method}: ${next.href}`, signal)) throw new Error("Redirect HTTP non autorizzato");
      signal.throwIfAborted(); hookToolContext.getStore()?.revalidatePermissionCall?.();
      ctx.guardToolCall?.({ type: "tool_call", id: "http-redirect", name: "web_fetch", input: { ...input, url: next.href, method } });
      if (ctx.permissionDecision?.({ type: "tool_call", id: "http-redirect", name: "web_fetch", input: { ...input, url: next.href, method } }) === "deny") throw new Error("Redirect HTTP negato dai permessi");
    }
    if (next.origin !== url.origin) headers = new Headers([...headers].filter(([name]) => ["accept", "accept-language", "content-type", "user-agent"].includes(name)));
    if (response.status === 303 && method !== "HEAD" || [301, 302].includes(response.status) && method === "POST") {
      method = "GET"; body = undefined; headers.delete("content-type");
    }
    url = next;
  }
  } catch (error) { throw new Error(redact(errorText(error))); }
}
