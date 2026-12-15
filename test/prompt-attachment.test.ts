import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildPrompt,
  extractRefs,
  normalizeRef,
  mimeFromPath,
  expandRefsInText,
  type RefResolver,
} from "../src/core/prompt-attachment.js";
import { toAnthropicMessages } from "../src/providers/anthropic.js";
import type { CompletionRequest, ImagePart } from "../src/core/types.js";

function fakeResolver(map: Record<string, string>): RefResolver {
  return {
    resolvePath: (id) => map[id],
    expand: (text) => text.replace(/img\s*#\s*\d+/gi, (raw) => {
      const label = `img #${raw.replace(/[^\d]/g, "")}`;
      return map[label] ?? raw;
    }),
  };
}

const PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

test("extractRefs: trova img #N in ordine, senza duplicati, tollerando spazi", () => {
  const refs = extractRefs("vedi img #1 e IMG  #  2, poi di nuovo img#1");
  assert.deepEqual(refs, ["img #1", "img #2"]);
});

test("normalizeRef: canonicalizza qualsiasi forma", () => {
  assert.equal(normalizeRef("IMG  #  3"), "img #3");
  assert.equal(normalizeRef("img#10"), "img #10");
});

test("mimeFromPath: deduce il MIME dall'estensione", () => {
  assert.equal(mimeFromPath("/tmp/a.png"), "image/png");
  assert.equal(mimeFromPath("/tmp/a.JPG"), "image/jpeg");
  assert.equal(mimeFromPath("/tmp/a.webp"), "image/webp");
  assert.equal(mimeFromPath("/tmp/a.bin"), "image/png");
});

test("buildPrompt: risolve img #N, rilegge i bytes e produce TextPart + ImagePart", async () => {
  const refs = fakeResolver({ "img #1": "/tmp/shot.png" });
  const reads: string[] = [];
  const out = await buildPrompt("guarda img #1 grazie", refs, {
    reader: async (p) => { reads.push(p); return PNG_BYTES; },
  });

  assert.deepEqual(reads, ["/tmp/shot.png"]);
  assert.deepEqual(out.attached, ["img #1"]);
  assert.deepEqual(out.missing, []);
  assert.deepEqual(out.unreadable, []);

  assert.equal(out.parts.length, 2);
  assert.equal(out.parts[0]?.type, "text");
  const img = out.parts[1] as ImagePart;
  assert.equal(img.type, "image");
  assert.equal(img.mime, "image/png");
  assert.equal(img.data, Buffer.from(PNG_BYTES).toString("base64"));
  assert.equal(img.source, "/tmp/shot.png");
});

test("buildPrompt: piu' immagini in ordine, riferimento sconosciuto -> missing", async () => {
  const refs = fakeResolver({ "img #1": "/a.png", "img #2": "/b.jpg" });
  const out = await buildPrompt("img #1 img #2 img #9", refs, {
    reader: async () => PNG_BYTES,
  });
  assert.deepEqual(out.attached, ["img #1", "img #2"]);
  assert.deepEqual(out.missing, ["img #9"]);
  const images = out.parts.filter((p) => p.type === "image") as ImagePart[];
  assert.equal(images.length, 2);
  assert.equal(images[0]?.mime, "image/png");
  assert.equal(images[1]?.mime, "image/jpeg");
});

test("buildPrompt: file illeggibile -> unreadable, non blocca il resto", async () => {
  const refs = fakeResolver({ "img #1": "/ok.png", "img #2": "/broken.png" });
  const out = await buildPrompt("img #1 img #2", refs, {
    reader: async (p) => {
      if (p === "/broken.png") throw new Error("EACCES");
      return PNG_BYTES;
    },
  });
  assert.deepEqual(out.attached, ["img #1"]);
  assert.deepEqual(out.unreadable, ["img #2"]);
});

test("buildPrompt: rispetta maxTotalBytes (immagini oltre il tetto saltate)", async () => {
  const refs = fakeResolver({ "img #1": "/a.png", "img #2": "/b.png" });
  const big = new Uint8Array(10);
  const out = await buildPrompt("img #1 img #2", refs, {
    reader: async () => big,
    maxTotalBytes: 12,
  });
  assert.deepEqual(out.attached, ["img #1"]);
  assert.deepEqual(out.unreadable, ["img #2"]);
});

test("buildPrompt: solo testo, nessun ref -> un solo TextPart", async () => {
  const out = await buildPrompt("nessuna immagine qui", fakeResolver({}));
  assert.equal(out.parts.length, 1);
  assert.equal(out.parts[0]?.type, "text");
  assert.deepEqual(out.attached, []);
});

test("expandRefsInText: usa expand() del resolver per sostituire i path", () => {
  const refs = fakeResolver({ "img #1": "/tmp/x.png" });
  assert.equal(expandRefsInText("ecco img #1", refs), "ecco /tmp/x.png");
});

test("expandRefsInText: fallback su resolvePath se expand assente", () => {
  const refs: RefResolver = { resolvePath: (id) => (id === "img #1" ? "/y.png" : undefined) };
  assert.equal(expandRefsInText("ecco img #1 e img #2", refs), "ecco /y.png e img #2");
});

test("toApiMessages (anthropic): ImagePart -> blocco image base64", () => {
  const req = {
    system: "",
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "guarda" },
          { type: "image", data: "QUJD", mime: "image/png", source: "/x.png" },
        ],
      },
    ],
    tools: [],
    model: "claude-sonnet-4-6",
    maxTokens: 1024,
    signal: new AbortController().signal,
  } as unknown as CompletionRequest;

  const api = toAnthropicMessages(req) as Array<{ role: string; content: Array<Record<string, unknown>> }>;
  assert.equal(api.length, 1);
  const blocks = api[0]!.content;
  assert.equal(blocks[0]?.["type"], "text");
  assert.equal(blocks[1]?.["type"], "image");
  const source = blocks[1]?.["source"] as Record<string, unknown>;
  assert.equal(source["type"], "base64");
  assert.equal(source["media_type"], "image/png");
  assert.equal(source["data"], "QUJD");
});

test("toApiMessages (anthropic): un SVG storico o camuffato non raggiunge il blocco image", () => {
  const svg = Buffer.from('<?xml version="1.0"?><svg width="12000" height="9000"></svg>').toString("base64");
  const req = {
    system: "",
    messages: [{ role: "user", content: [
      { type: "image", data: svg, mime: "image/svg+xml" },
      { type: "image", data: svg, mime: "image/png" },
    ] }],
    tools: [], model: "claude-sonnet-4-6", maxTokens: 1024,
    signal: new AbortController().signal,
  } as unknown as CompletionRequest;
  const api = toAnthropicMessages(req) as Array<{ content: Array<Record<string, unknown>> }>;
  assert.deepEqual(api[0]?.content.map((block) => block["type"]), ["text", "text"]);
});
