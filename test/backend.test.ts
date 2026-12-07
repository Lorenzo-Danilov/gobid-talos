import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashPassword, verifyPassword, signToken, verifyToken } from "../src/backend/crypto.js";
import { UserStore } from "../src/backend/users.js";
import { ConversationStore } from "../src/backend/conversations.js";
import { AuthService } from "../src/backend/auth.js";
import { Router } from "../src/backend/http.js";
import { buildBackendConfig } from "../src/backend/config.js";
import { HttpError } from "../src/backend/types.js";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "talos-backend-"));
}


test("crypto: password hash verifica correttamente", () => {
  const stored = hashPassword("super-secret-123");
  assert.ok(verifyPassword("super-secret-123", stored));
  assert.ok(!verifyPassword("wrong-password", stored));
});

test("crypto: JWT firma e verifica round-trip", () => {
  const { token, expiresAt } = signToken({ sub: "usr_1", email: "a@b.c" }, "secret", 3600);
  const payload = verifyToken(token, "secret");
  assert.ok(payload);
  assert.equal(payload?.sub, "usr_1");
  assert.equal(payload?.email, "a@b.c");
  assert.ok(expiresAt > Date.now());
});

test("crypto: JWT con segreto sbagliato e' rifiutato", () => {
  const { token } = signToken({ sub: "usr_1", email: "a@b.c" }, "secret", 3600);
  assert.equal(verifyToken(token, "other"), null);
});

test("crypto: JWT scaduto e' rifiutato", () => {
  const { token } = signToken({ sub: "usr_1", email: "a@b.c" }, "secret", -1);
  assert.equal(verifyToken(token, "secret"), null);
});


test("users: register + authenticate", () => {
  const store = UserStore.open(tmp());
  const u = store.register("Mario@Example.com", "password123");
  assert.equal(u.email, "mario@example.com");
  const auth = store.authenticate("mario@example.com", "password123");
  assert.equal(auth.id, u.id);
});

test("users: email duplicata -> 409", () => {
  const store = UserStore.open(tmp());
  store.register("dup@example.com", "password123");
  assert.throws(() => store.register("dup@example.com", "password123"), (e) => e instanceof HttpError && e.status === 409);
});

test("users: password debole -> 400", () => {
  const store = UserStore.open(tmp());
  assert.throws(() => store.register("a@b.com", "short"), (e) => e instanceof HttpError && e.status === 400);
});

test("users: credenziali errate -> 401", () => {
  const store = UserStore.open(tmp());
  store.register("x@y.com", "password123");
  assert.throws(() => store.authenticate("x@y.com", "nope"), (e) => e instanceof HttpError && e.status === 401);
});

test("users: persistenza tra istanze", () => {
  const dir = tmp();
  const a = UserStore.open(dir);
  const u = a.register("persist@example.com", "password123");
  const b = UserStore.open(dir);
  assert.equal(b.get(u.id)?.email, "persist@example.com");
});


test("auth: register emette token risolvibile", () => {
  const dir = tmp();
  const config = buildBackendConfig({ TALOS_BACKEND_DATA_DIR: dir, TALOS_BACKEND_JWT_SECRET: "test-secret" });
  const users = UserStore.open(config.dataDir);
  const auth = new AuthService(users, config);
  const result = auth.register("login@example.com", "password123");
  assert.ok(result.token);
  assert.equal(result.user.email, "login@example.com");
  const resolved = auth.resolve(result.token);
  assert.equal(resolved?.user.id, result.user.id);
});

test("auth: token invalido non risolve", () => {
  const dir = tmp();
  const config = buildBackendConfig({ TALOS_BACKEND_DATA_DIR: dir, TALOS_BACKEND_JWT_SECRET: "test-secret" });
  const auth = new AuthService(UserStore.open(config.dataDir), config);
  assert.equal(auth.resolve("garbage.token.here"), null);
  assert.equal(auth.resolve(null), null);
});


test("conversations: create + list + ownership", () => {
  const dir = tmp();
  const store = ConversationStore.open(dir, join(dir, "sessions"));
  const conv = store.create("usr_1", { model: "anthropic/claude-sonnet-4-6", title: "Test" });
  assert.equal(conv.userId, "usr_1");
  assert.equal(store.listFor("usr_1").length, 1);
  assert.equal(store.listFor("usr_2").length, 0);
});

test("conversations: require nega accesso ad altro utente", () => {
  const dir = tmp();
  const store = ConversationStore.open(dir, join(dir, "sessions"));
  const conv = store.create("usr_1", { model: "m" });
  assert.throws(() => store.require(conv.id, "usr_2"), (e) => e instanceof HttpError && e.status === 403);
  assert.throws(() => store.require("nope", "usr_1"), (e) => e instanceof HttpError && e.status === 404);
});

test("conversations: rename + delete + persistenza", () => {
  const dir = tmp();
  const sess = join(dir, "sessions");
  const store = ConversationStore.open(dir, sess);
  const conv = store.create("usr_1", { model: "m" });
  store.rename(conv.id, "usr_1", "Nuovo titolo");
  const reloaded = ConversationStore.open(dir, sess);
  assert.equal(reloaded.require(conv.id, "usr_1").title, "Nuovo titolo");
  reloaded.delete(conv.id, "usr_1");
  const after = ConversationStore.open(dir, sess);
  assert.equal(after.listFor("usr_1").length, 0);
});

test("conversations: messages proietta il dialogo della Session", async () => {
  const dir = tmp();
  const sess = join(dir, "sessions");
  const store = ConversationStore.open(dir, sess);
  const conv = store.create("usr_1", { model: "m" });
  const session = store.openSession(conv.id);
  session.append({ role: "user", content: [{ type: "text", text: "ciao" }] });
  session.append({ role: "assistant", content: [{ type: "text", text: "salve" }] });
  const msgs = store.messages(conv.id, "usr_1");
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0]?.text, "ciao");
  assert.equal(msgs[1]?.role, "assistant");
});


test("router: matching con parametri", () => {
  const r = new Router();
  const noop = () => {};
  r.get("/api/conversations/:id", noop);
  r.post("/api/conversations", noop);
  const m = r.resolve("GET", "/api/conversations/abc123");
  assert.ok(m);
  assert.equal(m?.match.params["id"], "abc123");
  assert.ok(r.resolve("POST", "/api/conversations"));
  assert.equal(r.resolve("GET", "/api/unknown"), null);
  assert.equal(r.resolve("DELETE", "/api/conversations"), null);
});
