export async function consumeEventStream(response: Response, onEvent: (event: { type: string; data: string; id?: string }) => Promise<void>, signal: AbortSignal): Promise<void> {
  if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("text/event-stream")) { await response.body?.cancel(); throw new Error("Stream SSE MCP non disponibile"); }
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = "", data: string[] = [], type = "message", id: string | undefined, size = 0, previousCR = false;
  const abort = () => { void reader.cancel().catch(() => {}); }; signal.addEventListener("abort", abort, { once: true });
  const line = async (text: string) => {
    if (!text) {
      if (data.length || id !== undefined) await onEvent({ type, data: data.join("\n"), ...(id !== undefined ? { id } : {}) });
      data = []; type = "message"; id = undefined; size = 0; return;
    }
    size += text.length; if (size > 8 * 1024 * 1024) throw new Error("Evento SSE MCP troppo grande");
    if (text.startsWith(":")) return;
    const colon = text.indexOf(":"), key = colon < 0 ? text : text.slice(0, colon);
    const value = colon < 0 ? "" : text.slice(colon + 1).replace(/^ /, "");
    if (key === "data") data.push(value);
    else if (key === "event") type = value || "message";
    else if (key === "id" && !value.includes("\0")) { if (value.length > 8192) throw new Error("ID SSE MCP troppo grande"); id = value; }
  };
  try {
    while (!signal.aborted) {
      const part = await reader.read(); if (part.done) return;
      const text = decoder.decode(part.value, { stream: true });
      let start = 0;
      for (let index = 0; index < text.length; index++) {
        const char = text[index];
        if (previousCR) { previousCR = false; if (char === "\n") { start = index + 1; continue; } }
        if (char !== "\r" && char !== "\n") continue;
        buffer += text.slice(start, index); await line(buffer); buffer = ""; start = index + 1; previousCR = char === "\r";
      }
      buffer += text.slice(start);
      if (buffer.length + size > 8 * 1024 * 1024) throw new Error("Evento SSE MCP troppo grande");
    }
  } finally { signal.removeEventListener("abort", abort); try { await reader.cancel(); } catch (error) { if (!signal.aborted) throw error; } }
}
