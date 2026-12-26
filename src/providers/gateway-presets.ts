export interface GatewayAuth {
  readonly keyHeader?: string;
  readonly headers?: Readonly<Record<string, string>>;
}
export interface GatewayHeader { readonly name: string; readonly secret: boolean; readonly example: string }
export interface GatewayPreset {
  readonly id: "litellm" | "kong" | "portkey" | "bifrost";
  readonly label: string;
  readonly baseUrl: string;
  readonly keyHeader?: string;
  readonly headers: readonly GatewayHeader[];
}

export const GATEWAY_PRESETS: readonly GatewayPreset[] = [
  { id: "litellm", label: "LiteLLM", baseUrl: "http://localhost:4000/v1", headers: [] },
  { id: "kong", label: "Kong", baseUrl: "http://localhost:8000/v1", keyHeader: "apikey", headers: [] },
  { id: "portkey", label: "Portkey", baseUrl: "https://api.portkey.ai/v1", keyHeader: "x-portkey-api-key", headers: [
    { name: "x-portkey-provider", secret: false, example: "@openai-prod" },
    { name: "x-portkey-config", secret: true, example: "pc-..." },
  ] },
  { id: "bifrost", label: "Bifrost", baseUrl: "http://localhost:8080/v1", keyHeader: "x-bf-vk", headers: [] },
];

export function gatewayPreset(name: string): GatewayPreset | undefined {
  const words = name.toLowerCase().replace(/lite[\s-]+llm/g, "litellm").replace(/hong[\s-]+kong/g, "").split(/[^a-z0-9]+/);
  return GATEWAY_PRESETS.find(preset => words.includes(preset.id));
}

const RESERVED = new Set(["host", "content-type", "content-length", "transfer-encoding", "connection", "accept", "cookie", "upgrade", "proxy-authorization"]);

function headerName(value: string): string {
  const name = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(name) || RESERVED.has(name)) throw new Error("Nome header non valido.");
  return name;
}

export function normalizeGatewayAuth(auth: GatewayAuth): GatewayAuth {
  const keyHeader = auth.keyHeader === undefined ? undefined : headerName(auth.keyHeader);
  const entries = Object.entries(auth.headers ?? {}).map(([name, value]) => {
    if (typeof value !== "string" || !value.trim() || value.length > 8192 || /[^\x20-\x7e]/.test(value)) throw new Error("Valore header non valido.");
    return [headerName(name), value.trim()] as const;
  });
  if (entries.length > 16) throw new Error("Troppi header.");
  if (entries.some(([name]) => name === (keyHeader ?? "authorization"))) throw new Error("La chiave va indicata come API key, non tra gli header.");
  return { ...(keyHeader && keyHeader !== "authorization" ? { keyHeader } : {}), ...(entries.length ? { headers: Object.fromEntries(entries) } : {}) };
}

export function hasGatewayHeaders(auth: GatewayAuth): boolean { return !!auth.keyHeader || Object.keys(auth.headers ?? {}).length > 0; }

export function gatewayHeaders(key: string, auth: GatewayAuth = {}): Record<string, string> {
  return { ...auth.headers, ...(key ? auth.keyHeader ? { [auth.keyHeader]: key } : { authorization: `Bearer ${key}` } : {}) };
}
