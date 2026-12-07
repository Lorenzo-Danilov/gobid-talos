import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ImageReadDedupe, imageReadDedupeEnabled } from "../src/tools/image-read-dedupe.js";
import { builtinTools } from "../src/tools/builtin.js";

test("un'immagine invariata riletta riceve una nota, la rilettura successiva la riallega", () => {
  const dedupe = new ImageReadDedupe();
  const a = Buffer.from("img-a"), b = Buffer.from("img-b");
  assert.equal(dedupe.shouldAttach("s", "/x.png", a), true);
  assert.equal(dedupe.shouldAttach("s", "/x.png", a), false);
  assert.equal(dedupe.shouldAttach("s", "/x.png", a), true);
  assert.equal(dedupe.shouldAttach("s", "/x.png", b), true);
  assert.equal(dedupe.shouldAttach("altra", "/x.png", b), true);
  assert.equal(imageReadDedupeEnabled({ TALOS_IMAGE_READ_DEDUPE: "0" }), false);
});

test("read_file non rimanda la stessa immagine due volte di fila nella stessa sessione", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "read-image-"));
  writeFileSync(join(cwd, "a.png"), Buffer.from("89504e470d0a1a0a0000", "hex"));
  const read = builtinTools.find(tool => tool.name === "read_file")!;
  const ctx = { cwd, sessionId: "s-dedupe", signal: new AbortController().signal, confirm: async () => true } as never;
  const first = await read.handler({ path: "a.png" }, ctx) as { media?: unknown[] };
  assert.equal(first.media?.length, 1);
  const second = await read.handler({ path: "a.png" }, ctx);
  assert.equal(typeof second, "string");
  assert.match(second as string, /gia' allegata/);
  const third = await read.handler({ path: "a.png" }, ctx) as { media?: unknown[] };
  assert.equal(third.media?.length, 1);
});
