import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import {
  Session,
  SessionIdError,
  sessionFilePath,
  validateSessionId,
} from "../src/core/session.js";
import type { Message } from "../src/core/types.js";

function userMsg(text: string): Message {
  return { role: "user", content: [{ type: "text", text }] };
}

test("session id: gli ID Talos validi restano compatibili e confinati", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-session-path-"));
  const sessions = join(root, "sessions");
  const valid = [
    "s-mabc123",
    "kw-s-mabc123-castle.test_2",
    "rev-s-mabc123-1760000000000",
    "sessione leggibile 01",
  ];

  for (const id of valid) {
    assert.equal(validateSessionId(id), id);
    const file = sessionFilePath(sessions, id);
    const rel = relative(sessions, file);
    assert.equal(isAbsolute(rel), false);
    assert.ok(!rel.startsWith(".."));

    const session = Session.create(sessions, id);
    session.append(userMsg(id));
    assert.equal(Session.load(sessions, id).history().length, 1);
    assert.equal(existsSync(file), true);
  }
});

test("session id: blocca traversal POSIX e Windows prima di toccare file esterni", () => {
  const root = mkdtempSync(join(tmpdir(), "talos-session-traversal-"));
  const sessions = join(root, "nested", "sessions");
  const invalid = [
    "../../escape",
    "safe/../escape",
    "/tmp/escape",
    "..\\..\\escape",
    "safe\\..\\escape",
    "C:\\temp\\escape",
    "\\\\server\\share\\escape",
    "C:escape",
    ".",
    "..",
  ];

  for (const id of invalid) {
    assert.throws(
      () => Session.create(sessions, id),
      (err) => err instanceof SessionIdError && /ID sessione non valido/u.test(err.message),
      id,
    );
    assert.throws(() => Session.load(sessions, id), SessionIdError, id);
  }

  assert.equal(existsSync(join(root, "escape.jsonl")), false);
});

test("session id: rifiuta nomi filesystem non portabili con errore chiaro", () => {
  for (const id of ["", " leading", "trailing ", "trail.", "NUL", "CON.log", "bad:name", "bad\u0000name"]) {
    assert.throws(
      () => validateSessionId(id),
      (err) => err instanceof SessionIdError && err.message.includes(JSON.stringify(id)),
    );
  }
});
