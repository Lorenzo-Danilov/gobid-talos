import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TempImageStore, TempStorageError } from "../src/backend/temp-image-store.js";

function freshDir(): string {
  return mkdtempSync(join(tmpdir(), "talos-tempimg-test-"));
}

function fakeClock(start = 1_000): { now: () => number; advance: (ms: number) => void } {
  let t = start;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

test("store: salva i bytes in un path univoco e restituisce metadati coerenti", () => {
  const dir = freshDir();
  try {
    const store = TempImageStore.open({ dir });
    const ref = store.store(PNG, { mime: "image/png" });
    assert.ok(ref.id.length > 0);
    assert.ok(ref.path.startsWith(dir));
    assert.ok(ref.path.endsWith(".png"));
    assert.equal(ref.size, PNG.length);
    assert.equal(ref.mime, "image/png");
    assert.ok(ref.expiresAt > ref.createdAt);
    assert.ok(existsSync(ref.path));
    assert.deepEqual(readFileSync(ref.path), PNG);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("store: due salvataggi producono path diversi", () => {
  const dir = freshDir();
  try {
    const store = TempImageStore.open({ dir });
    const a = store.store(PNG, { mime: "image/png" });
    const b = store.store(PNG, { mime: "image/png" });
    assert.notEqual(a.id, b.id);
    assert.notEqual(a.path, b.path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("store: estensione bin per mime sconosciuto o assente", () => {
  const dir = freshDir();
  try {
    const store = TempImageStore.open({ dir });
    assert.ok(store.store(PNG).path.endsWith(".bin"));
    assert.ok(store.store(PNG, { mime: "application/zip" }).path.endsWith(".bin"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("store: rifiuta buffer vuoto e payload troppo grande", () => {
  const dir = freshDir();
  try {
    const store = TempImageStore.open({ dir, maxBytes: 4 });
    assert.throws(() => store.store(Buffer.alloc(0)), TempStorageError);
    assert.throws(() => store.store(Buffer.alloc(5)), TempStorageError);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("getPath/get/read: ritornano il file vivo", () => {
  const dir = freshDir();
  try {
    const store = TempImageStore.open({ dir });
    const ref = store.store(PNG, { mime: "image/png" });
    assert.equal(store.getPath(ref.id), ref.path);
    assert.equal(store.get(ref.id)?.size, PNG.length);
    assert.deepEqual(store.read(ref.id), PNG);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("scadenza: dopo il TTL il file e' considerato morto e ripulito", () => {
  const dir = freshDir();
  const clock = fakeClock();
  try {
    const store = TempImageStore.open({ dir, ttlMs: 1000, now: clock.now });
    const ref = store.store(PNG, { mime: "image/png" });
    assert.equal(store.getPath(ref.id), ref.path);
    clock.advance(1001);
    assert.equal(store.getPath(ref.id), null);
    assert.equal(store.get(ref.id), null);
    assert.ok(!existsSync(ref.path));
    assert.throws(() => store.read(ref.id), TempStorageError);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ttl per-file: override del TTL di default", () => {
  const dir = freshDir();
  const clock = fakeClock();
  try {
    const store = TempImageStore.open({ dir, ttlMs: 10_000, now: clock.now });
    const ref = store.store(PNG, { mime: "image/png", ttlMs: 500 });
    clock.advance(600);
    assert.equal(store.getPath(ref.id), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sweep: rimuove solo i file scaduti e ritorna il conteggio", () => {
  const dir = freshDir();
  const clock = fakeClock();
  try {
    const store = TempImageStore.open({ dir, ttlMs: 1000, now: clock.now });
    const a = store.store(PNG, { mime: "image/png", ttlMs: 500 });
    const b = store.store(PNG, { mime: "image/png", ttlMs: 5000 });
    clock.advance(600);
    assert.equal(store.sweep(), 1);
    assert.ok(!existsSync(a.path));
    assert.ok(existsSync(b.path));
    assert.equal(store.size, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("delete: idempotente, rimuove il singolo file", () => {
  const dir = freshDir();
  try {
    const store = TempImageStore.open({ dir });
    const ref = store.store(PNG, { mime: "image/png" });
    assert.equal(store.delete(ref.id), true);
    assert.ok(!existsSync(ref.path));
    assert.equal(store.delete(ref.id), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("clear: rimuove tutti i file gestiti e gli orfani col prefisso", () => {
  const dir = freshDir();
  try {
    const store = TempImageStore.open({ dir });
    const a = store.store(PNG, { mime: "image/png" });
    const b = store.store(PNG, { mime: "image/jpeg" });
    const removed = store.clear();
    assert.ok(removed >= 2);
    assert.ok(!existsSync(a.path));
    assert.ok(!existsSync(b.path));
    assert.equal(store.size, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
