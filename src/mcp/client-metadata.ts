import { recordOrEmpty } from "../core/values.js";

export const CLIENT_METADATA_ADDRESS = "https://lorenzo-danilov.github.io/gobid-talos/mcp-client.json";
export const CLIENT_METADATA_PORTS: readonly number[] = [41571, 41572, 41573];

export function clientMetadataDocument(address: string): Readonly<Record<string, unknown>> {
  return {
    client_id: clientMetadataUrl(address).href,
    client_name: "GobidGroup Talos",
    client_uri: "https://gobidgroup.com",
    redirect_uris: CLIENT_METADATA_PORTS.map(port => `http://localhost:${port}/callback`),
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    application_type: "native",
  };
}

export function clientMetadataUrl(raw: string): URL {
  const invalid = new Error("Indirizzo del documento client OAuth non valido: serve un URL https con un percorso, senza query, frammento, credenziali o segmenti . e ..");
  let url: URL;
  try { url = new URL(raw); } catch { throw invalid; }
  if (url.protocol !== "https:" || url.pathname === "/" || url.username || url.password || /[?#]/.test(raw)
    || url.href !== raw || /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(raw.slice("https://".length))) throw invalid;
  return url;
}

export function clientMetadataAddress(configured: string | undefined, env: NodeJS.ProcessEnv): string | undefined {
  const own = configured ?? env["TALOS_MCP_CLIENT_METADATA_URL"]?.trim();
  if (/^(?:0|off|false|no)$/i.test(own ?? "")) return undefined;
  return own ? clientMetadataUrl(own).href : CLIENT_METADATA_ADDRESS;
}

export function acceptsClientMetadata(metadata: Readonly<Record<string, unknown>>): boolean {
  const methods = metadata["token_endpoint_auth_methods_supported"];
  return metadata["client_id_metadata_document_supported"] === true && (!Array.isArray(methods) || methods.includes("none"));
}

export function clientMetadataPorts(document: unknown, address: string): readonly number[] {
  const fields = recordOrEmpty(document), redirects = fields["redirect_uris"];
  if (fields["client_id"] !== address || typeof fields["client_name"] !== "string" || !fields["client_name"].trim() || !Array.isArray(redirects)) return [];
  if (fields["client_secret"] !== undefined || (fields["token_endpoint_auth_method"] ?? "none") !== "none") return [];
  return redirects.flatMap(redirect => {
    const port = typeof redirect === "string" ? /^http:\/\/localhost:(\d{1,5})\/callback$/.exec(redirect)?.[1] : undefined;
    return port && Number(port) > 0 && Number(port) < 65536 ? [Number(port)] : [];
  });
}
