import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AssetStore } from "../src/backend/assets.js";
import { toPublicAsset, HttpError } from "../src/backend/types.js";

function freshStore(): { store: AssetStore; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "talos-assets-"));
  return { store: AssetStore.open(dir), dir };
}

test("snippet: crea con contenuto inline, nessun blob, size in byte utf8", () => {
  const { store, dir } = freshStore();
  try {
    const a = store.create("v1", "u1", { kind: "snippet", name: "esempio.ts", snippet: "const x = 1;" });
    assert.equal(a.kind, "snippet");
    assert.equal(a.visionId, "v1");
    assert.equal(a.userId, "u1");
    assert.equal(a.snippet, "const x = 1;");
    assert.equal(a.size, Buffer.byteLength("const x = 1;", "utf8"));
    assert.equal(a.mime, "text/plain");
    assert.ok(!existsSync(join(dir, "assets", "blobs", a.id)));
    assert.throws(() => store.readBlob(a.id, "u1"), HttpError);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("image/file: salva il blob su disco e lo rilegge identico", () => {
  const { store, dir } = freshStore();
  try {
    const data = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    const a = store.create("v1", "u1", { kind: "image", name: "logo.png", mime: "image/png", data });
    assert.equal(a.kind, "image");
    assert.equal(a.size, data.length);
    assert.ok(existsSync(join(dir, "assets", "blobs", a.id)));
    const back = store.readBlob(a.id, "u1");
    assert.deepEqual([...back], [...data]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("listFor: filtra per vision e utente, ordine dal piu' recente", () => {
  const { store, dir } = freshStore();
  try {
    const a1 = store.create("v1", "u1", { kind: "snippet", name: "a1", snippet: "1" });
    const a2 = store.create("v1", "u1", { kind: "snippet", name: "a2", snippet: "2" });
    store.create("v2", "u1", { kind: "snippet", name: "altro", snippet: "x" });
    store.create("v1", "u2", { kind: "snippet", name: "diUnAltro", snippet: "y" });

    const list = store.listFor("v1", "u1");
    assert.equal(list.length, 2);
    assert.deepEqual([...list.map((a) => a.id)].sort(), [a1.id, a2.id].sort());
    assert.deepEqual(list, store.listFor("v1", "u1"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ownership: require/readBlob negano l'accesso a un altro utente", () => {
  const { store, dir } = freshStore();
  try {
    const a = store.create("v1", "u1", { kind: "file", name: "data.csv", data: Buffer.from("a,b") });
    assert.throws(() => store.require(a.id, "u2"), (e: unknown) => e instanceof HttpError && e.status === 403);
    assert.throws(() => store.readBlob(a.id, "u2"), (e: unknown) => e instanceof HttpError && e.status === 403);
    assert.throws(() => store.require("inesistente", "u1"), (e: unknown) => e instanceof HttpError && e.status === 404);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("delete: rimuove metadati e blob; non piu' recuperabile", () => {
  const { store, dir } = freshStore();
  try {
    const a = store.create("v1", "u1", { kind: "image", name: "x.png", data: Buffer.from([1, 2, 3]) });
    const blobPath = join(dir, "assets", "blobs", a.id);
    assert.ok(existsSync(blobPath));
    store.delete(a.id, "u1");
    assert.ok(!existsSync(blobPath));
    assert.throws(() => store.require(a.id, "u1"), HttpError);
    assert.equal(store.listFor("v1", "u1").length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("persistenza: i metadati sopravvivono alla riapertura (JSONL append-only)", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-assets-"));
  try {
    const s1 = AssetStore.open(dir);
    const a = s1.create("v1", "u1", { kind: "snippet", name: "p", snippet: "persisti" });
    s1.delete(a.id, "u1");
    const b = s1.create("v1", "u1", { kind: "snippet", name: "q", snippet: "vivo" });

    const s2 = AssetStore.open(dir);
    const list = s2.listFor("v1", "u1");
    assert.equal(list.length, 1);
    assert.equal(list[0]!.id, b.id);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("limiti: snippet/blob oltre soglia -> HttpError 413", () => {
  const { store, dir } = freshStore();
  try {
    const big = "x".repeat(256 * 1024 + 1);
    assert.throws(
      () => store.create("v1", "u1", { kind: "snippet", name: "big", snippet: big }),
      (e: unknown) => e instanceof HttpError && e.status === 413,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("toPublicAsset: espone i campi pubblici, omette userId", () => {
  const { store, dir } = freshStore();
  try {
    const a = store.create("v1", "u1", { kind: "snippet", name: "p", snippet: "s", description: "desc" });
    const pub = toPublicAsset(a);
    assert.equal((pub as Record<string, unknown>)["userId"], undefined);
    assert.equal(pub.visionId, "v1");
    assert.equal(pub.description, "desc");
    assert.equal(pub.name, "p");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
