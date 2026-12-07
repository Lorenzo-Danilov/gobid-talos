export async function boundedResponseBytes(response: Response, limit: number): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read(); if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > limit) throw new Error("Risposta troppo grande");
      chunks.push(chunk.value);
    }
    return Buffer.concat(chunks, size);
  } finally { await reader.cancel(); }
}

export async function boundedResponseText(response: Response, limit: number): Promise<string> {
  return decodeBody(await boundedResponseBytes(response, limit), response.headers.get("content-type"));
}

export function decodeBody(bytes: Uint8Array, contentType: string | null): string {
  const label = charsetOf(contentType) ?? (/html|xml/i.test(contentType ?? "") ? metaCharset(bytes) : undefined);
  if (label && !/^utf-?8$/i.test(label)) {
    try { return new TextDecoder(label as ConstructorParameters<typeof TextDecoder>[0]).decode(bytes); } catch { }
  }
  return new TextDecoder("utf-8").decode(bytes);
}

function charsetOf(contentType: string | null): string | undefined {
  return contentType?.match(/;\s*charset\s*=\s*"?([\w.:-]{1,40})/i)?.[1];
}

function metaCharset(bytes: Uint8Array): string | undefined {
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 2048)).toString("latin1");
  return head.match(/<meta[^>]{0,200}?charset\s*=\s*["']?([\w.:-]{1,40})/i)?.[1];
}
