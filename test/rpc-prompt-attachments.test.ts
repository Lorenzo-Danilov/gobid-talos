import { describe, expect, test } from "bun:test";
import { promptAttachments } from "../src/rpc/server.js";

describe("allegati del prompt RPC", () => {
  const signal = new AbortController().signal;

  test("audio e documenti diventano parti allegato, i testi diventano testo", async () => {
    const parts = await promptAttachments([
      { type: "audio", data: "UklGRg==", mediaType: "audio/wav" },
      { type: "document", data: "JVBERi0=", mediaType: "application/pdf", filename: "spec.pdf" },
      { type: "document", text: "note", mediaType: "text/plain" },
    ], {}, signal);
    expect(parts[0]).toEqual({ type: "attachment", kind: "audio", mime: "audio/wav", data: "UklGRg==" });
    expect(parts[1]).toEqual({ type: "attachment", kind: "document", mime: "application/pdf", data: "JVBERi0=", filename: "spec.pdf" });
    expect(parts[2]).toEqual(expect.objectContaining({ type: "text", text: "note" }));
  });

  test("senza contesto i path sono rifiutati e i dati non validi pure", async () => {
    await expect(promptAttachments([{ type: "document", path: "/etc/passwd" }], {}, signal)).rejects.toThrow(/path/);
    await expect(promptAttachments([{ type: "audio", data: "non base64!" }], {}, signal)).rejects.toThrow();
    await expect(promptAttachments([{ type: "video", data: "AAAA" }], {}, signal)).rejects.toThrow();
    expect(await promptAttachments(undefined, {}, signal)).toEqual([]);
  });
});
