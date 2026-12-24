import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isImageDataUri,
  parseImageDataUri,
  unquotePath,
  isImagePath,
} from "../src/tui/images.js";
import {
  ImageRegistry,
  detectImageSource,
  findImageRefs,
  imageTokenSpanAt,
} from "../src/tui/image-attachments.js";

const PNG_1PX =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PNG_DATA_URI = `data:image/png;base64,${PNG_1PX}`;

test("isImageDataUri: riconosce data URI immagine, rifiuta altro", () => {
  assert.equal(isImageDataUri(PNG_DATA_URI), true);
  assert.equal(isImageDataUri("data:text/plain;base64,aGk="), false);
  assert.equal(isImageDataUri("solo testo"), false);
  assert.equal(isImageDataUri("/percorso/foto.png"), false);
});

test("parseImageDataUri: estrae bytes e mime", () => {
  const parsed = parseImageDataUri(PNG_DATA_URI);
  assert.ok(parsed);
  assert.equal(parsed!.mime, "image/png");
  assert.ok(parsed!.bytes.length > 0);
  assert.equal(parsed!.bytes[0], 0x89);
  assert.equal(parsed!.bytes[1], 0x50);
  assert.equal(parseImageDataUri("data:image/png;base64,"), null);
});

test("unquotePath: rimuove apici/virgolette attorno al path", () => {
  assert.equal(unquotePath('"C:/foto/img.png"'), "C:/foto/img.png");
  assert.equal(unquotePath("'foto.png'"), "foto.png");
  assert.equal(unquotePath("  foto.png  "), "foto.png");
});

test("isImagePath: per estensione (case-insensitive)", () => {
  assert.equal(isImagePath("a.PNG"), true);
  assert.equal(isImagePath("b.jpeg"), true);
  assert.equal(isImagePath("c.txt"), false);
});

test("detectImageSource: data URI -> kind data", () => {
  const src = detectImageSource(PNG_DATA_URI, process.cwd());
  assert.ok(src);
  assert.equal(src!.kind, "data");
});

test("detectImageSource: path immagine esistente -> kind file; inesistente -> null", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-img-"));
  const file = join(dir, "shot.png");
  writeFileSync(file, Buffer.from(PNG_1PX, "base64"));
  try {
    const ok = detectImageSource(file, process.cwd());
    assert.ok(ok);
    assert.equal(ok!.kind, "file");
    assert.equal((ok as { path: string }).path, file);
    const okq = detectImageSource(`"${file}"`, process.cwd());
    assert.ok(okq);
    assert.equal(detectImageSource(join(dir, "manca.png"), process.cwd()), null);
    assert.equal(detectImageSource("ciao come va", process.cwd()), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ImageRegistry: bracketed references preserve legacy resolution", () => {
  const reg = new ImageRegistry();
  const a = reg.addFile("/x/a.png");
  const b = reg.addData(Buffer.from(PNG_1PX, "base64"), "image/png");
  assert.equal(a.ref, "[Image #1]");
  assert.equal(b.ref, "[Image #2]");
  assert.equal(reg.resolveRef(a.ref), a);
  assert.deepEqual(findImageRefs(`guarda ${a.ref} e ${b.ref}`), [1, 2]);
  assert.deepEqual(imageTokenSpanAt(a.ref, a.ref.length), { start: 0, end: a.ref.length, index: 1 });
  assert.equal(reg.imagePartsFor(b.ref)[0]!.source, b.ref);
  assert.equal(reg.count, 2);
  assert.equal(reg.get(1)!.kind, "file");
  assert.equal(reg.get(2)!.kind, "data");
  assert.equal(reg.resolveRef("IMG # 1")!.index, 1);
  assert.equal(reg.resolveRef("img#2")!.index, 2);
  assert.equal(reg.resolveRef("img #9"), undefined);
});

test("ImageRegistry.clear: il cambio sessione rimuove byte e resetta la numerazione", () => {
  const reg = new ImageRegistry();
  reg.addData(Buffer.from(PNG_1PX, "base64"), "image/png");
  reg.clear();
  assert.equal(reg.count, 0);
  assert.equal(reg.resolveRef("img #1"), undefined);
  assert.equal(reg.addFile("/x/new.png").ref, "[Image #1]");
});

test("ImageRegistry.add: instrada per kind", () => {
  const reg = new ImageRegistry();
  const f = reg.add({ kind: "file", path: "/p/q.jpg" });
  const d = reg.add({ kind: "data", bytes: Buffer.from("x"), mime: "image/png" });
  assert.equal(f.kind, "file");
  assert.equal(d.kind, "data");
  assert.equal(f.label, "q.jpg");
});

test("findImageRefs: trova tutti i riferimenti nel testo", () => {
  assert.deepEqual(findImageRefs("guarda img #1 e poi img #3"), [1, 3]);
  assert.deepEqual(findImageRefs("nessun riferimento"), []);
  assert.deepEqual(findImageRefs("IMG #2 maiuscolo"), [2]);
});

test("ImageRegistry.imagePartsFor: produce ImagePart dai ref nel testo (data)", () => {
  const reg = new ImageRegistry();
  reg.addData(Buffer.from(PNG_1PX, "base64"), "image/png", "incollata");
  const parts = reg.imagePartsFor("ecco img #1 guardala");
  assert.equal(parts.length, 1);
  assert.equal(parts[0]!.type, "image");
  assert.equal(parts[0]!.mime, "image/png");
  assert.equal(parts[0]!.data, PNG_1PX);
  assert.equal(parts[0]!.source, "[Image #1]");
});

test("ImageRegistry.imagePartsFor: legge i bytes da file e deduce il mime", () => {
  const dir = mkdtempSync(join(tmpdir(), "gobidgroup-imgparts-"));
  const file = join(dir, "foto.jpg");
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  writeFileSync(file, bytes);
  try {
    const reg = new ImageRegistry();
    reg.addFile(file);
    const parts = reg.imagePartsFor("vedi img #1");
    assert.equal(parts.length, 1);
    assert.equal(parts[0]!.mime, "image/jpeg");
    assert.equal(parts[0]!.data, bytes.toString("base64"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ImageRegistry.imagePartsFor: deduplica e segnala ref non risolti", () => {
  const reg = new ImageRegistry();
  reg.addData(Buffer.from(PNG_1PX, "base64"), "image/png");
  const parts = reg.imagePartsFor("img #1 e ancora img #1");
  assert.equal(parts.length, 1);
  assert.equal(parts[0]!.source, "[Image #1]");
  assert.throws(() => reg.imagePartsFor("img #1 e img #9"), /immagine #9 non c'è più/);
  assert.throws(() => reg.imagePartsFor("img #1", { maxTotalBytes: 1 }), /superano 0 MB/);
  reg.addFile("C:/file-non-presente/allegato.png");
  assert.throws(() => reg.imagePartsFor("img #2"), /Non riesco a leggere/);
});

test("ImageRegistry.imagePartsFor: nessun ref -> nessuna parte", () => {
  const reg = new ImageRegistry();
  reg.addData(Buffer.from(PNG_1PX, "base64"), "image/png");
  assert.deepEqual(reg.imagePartsFor("nessun allegato qui"), []);
});

test("imageTokenSpanAt: cursore dentro/dopo il token -> span intero", () => {
  const t = "ecco img #2 qui";
  const start = t.indexOf("img");
  const end = start + "img #2".length;
  const s1 = imageTokenSpanAt(t, end);
  assert.deepEqual(s1, { start, end, index: 2 });
  const s2 = imageTokenSpanAt(t, start + 3);
  assert.deepEqual(s2, { start, end, index: 2 });
});

test("imageTokenSpanAt: cursore fuori dal token -> null", () => {
  const t = "ecco img #2 qui";
  assert.equal(imageTokenSpanAt(t, 0), null);
  assert.equal(imageTokenSpanAt(t, t.length), null);
});
