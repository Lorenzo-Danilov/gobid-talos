const PRELUDE = 12, TRAILER = 4, MAX_FRAME = 24 * 1024 * 1024;
const STRING_HEADER = 7;
const FIXED_SIZES: Readonly<Record<number, number>> = { 0: 0, 1: 0, 2: 1, 3: 2, 4: 4, 5: 8, 8: 8, 9: 16 };

function frameHeaders(bytes: Buffer): Readonly<Record<string, string>> {
  const headers: Record<string, string> = {};
  for (let at = 0; at < bytes.length;) {
    const nameEnd = at + 1 + bytes[at]!, name = bytes.toString("utf8", at + 1, nameEnd), type = bytes[nameEnd]!;
    const fixed = FIXED_SIZES[type], start = nameEnd + (fixed === undefined ? 3 : 1), size = fixed ?? bytes.readUInt16BE(nameEnd + 1);
    if (type === STRING_HEADER) headers[name] = bytes.toString("utf8", start, start + size);
    at = start + size;
  }
  return headers;
}

function frameEvent(frame: Buffer): string | undefined {
  const headersEnd = PRELUDE + frame.readUInt32BE(4), headers = frameHeaders(frame.subarray(PRELUDE, headersEnd));
  const text = frame.toString("utf8", headersEnd, frame.length - TRAILER);
  if (headers[":message-type"] === "event") {
    const chunk = (JSON.parse(text || "{}") as { bytes?: string }).bytes;
    return chunk === undefined ? undefined : Buffer.from(chunk, "base64").toString("utf8");
  }
  let message = text;
  try { message = String((JSON.parse(text) as { message?: string }).message ?? text); } catch { message = text; }
  return JSON.stringify({ type: "error", error: { type: headers[":exception-type"] ?? headers[":error-code"] ?? "bedrock_error", message: message || headers[":error-message"] || "Bedrock" } });
}

export function awsEventsAsSse(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  let pending = Buffer.alloc(0);
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      pending = pending.length ? Buffer.concat([pending, chunk]) : Buffer.from(chunk);
      while (pending.length >= PRELUDE) {
        const size = pending.readUInt32BE(0);
        if (size < PRELUDE + TRAILER || size > MAX_FRAME) throw new Error("Risposta di Bedrock non valida");
        if (pending.length < size) return;
        const event = frameEvent(pending.subarray(0, size));
        pending = pending.subarray(size);
        if (event) controller.enqueue(Buffer.from(`data: ${event}\n\n`));
      }
    },
  }));
}
