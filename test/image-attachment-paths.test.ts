import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ImageRegistry } from "../src/tui/image-attachments.js";
import { sessionImagesDir } from "../src/core/session-temp.js";
import { replayImagePrompt } from "../src/tui/replay-attachments.js";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

test("addData salva l'immagine incollata nella cartella della sessione", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-img-paths-"));
  try {
    const reg = new ImageRegistry({ saveDir: () => dir });
    const att = reg.addData(PNG, "image/jpeg");
    assert.ok(att.path);
    assert.equal(dirname(att.path!), dir);
    assert.ok(att.path!.endsWith(".jpg"));
    assert.deepEqual(readFileSync(att.path!), PNG);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("withPaths aggiunge il percorso al riferimento una sola volta", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-img-paths-"));
  try {
    const reg = new ImageRegistry({ saveDir: () => dir });
    const att = reg.addData(PNG, "image/png");
    const once = reg.withPaths("guarda [Image #1] e [Image #2]");
    assert.equal(once, `guarda [Image #1] (file: ${att.path}) e [Image #2]`);
    assert.equal(reg.withPaths(once), once);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("senza cartella l'immagine resta in memoria e il testo non cambia", () => {
  const reg = new ImageRegistry({ saveDir: () => null });
  const att = reg.addData(PNG, "image/png");
  assert.equal(att.path, undefined);
  assert.equal(reg.withPaths("vedi [Image #1]"), "vedi [Image #1]");
  assert.equal(reg.imagePartsFor("[Image #1]").length, 1);
});

test("withPaths usa il percorso dei file allegati da disco", () => {
  const reg = new ImageRegistry();
  reg.addFile("/foto/schermata.png");
  assert.equal(reg.withPaths("img #1"), "img #1 (file: /foto/schermata.png)");
});

test("sessionImagesDir crea images accanto allo scratchpad con permessi privati", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-img-root-"));
  try {
    const env = { TALOS_TMPDIR: root };
    const dir = sessionImagesDir(env, join(root, "progetto", "sessions"), "s-1");
    assert.ok(dir);
    assert.ok(dir!.endsWith(join("progetto", "s-1", "images")));
    assert.equal(statSync(dir!).mode & 0o777, 0o700);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("replay nasconde il percorso aggiunto al riferimento", () => {
  const text = replayImagePrompt({
    role: "user",
    content: [
      { type: "text", text: "ecco [Image #1] (file: /tmp/x/image-1.png)" },
      { type: "image", data: PNG.toString("base64"), mime: "image/png", source: "[Image #1]" },
    ],
  } as never);
  assert.equal(text, "ecco [Image #1]");
});
