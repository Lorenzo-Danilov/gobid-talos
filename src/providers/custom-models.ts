import { normalizeProviderEndpoint } from "../core/custom-providers.js";

export async function discoverProviderModels(endpoint: string, apiKey: string, fetcher: typeof fetch = fetch): Promise<readonly string[]> {
  try {
    const base = normalizeProviderEndpoint(endpoint);
    const response = await fetcher(`${base}/models`, { method: "GET", redirect: "error", signal: AbortSignal.timeout(6000),
      headers: { accept: "application/json", ...(apiKey.trim() ? { authorization: `Bearer ${apiKey.trim()}` } : {}) } });
    if (!response.ok || !response.body) { await response.body?.cancel(); return []; }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = "", size = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > 8 * 1024 * 1024) { await reader.cancel(); return []; }
        text += decoder.decode(chunk.value, { stream: true });
      }
    } finally { reader.releaseLock(); }
    const json = JSON.parse(text + decoder.decode()) as { data?: unknown };
    if (!Array.isArray(json.data)) return [];
    return [...new Set(json.data.flatMap((item: unknown) => {
      const id = (item as { id?: unknown } | null)?.id;
      return typeof id === "string" && id.length > 0 && id.length <= 200 && !/[\s\x00-\x1f\x7f]/.test(id) ? [id] : [];
    }))].slice(0, 500);
  } catch { return []; }
}
