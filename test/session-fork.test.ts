import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session, listSessions } from "../src/core/session.js";
import { archiveSession, forkSession, SessionForkError } from "../src/core/session-fork.js";

function seeded(): { dir: string; id: string } {
  const dir = mkdtempSync(join(tmpdir(), "talos-fork-"));
  const session = Session.create(dir);
  session.append({ role: "user", content: [{ type: "text", text: "ciao" }] } as never);
  session.append({ role: "assistant", content: [{ type: "text", text: "risposta" }] } as never);
  mkdirSync(join(dir, session.id, "attachments"), { recursive: true });
  writeFileSync(join(dir, session.id, "attachments", "a.txt"), "allegato");
  writeFileSync(join(dir, session.id, "model-request.json"), "{}");
  return { dir, id: session.id };
}

describe("fork e archiviazione delle sessioni", () => {
  test("il fork copia cronologia e dati sotto un nuovo id senza toccare l'originale", () => {
    const { dir, id } = seeded();
    const forked = forkSession(dir, id);
    expect(forked).not.toBe(id);
    expect(Session.load(dir, forked).history().length).toBe(2);
    expect(readFileSync(join(dir, forked, "attachments", "a.txt"), "utf8")).toBe("allegato");
    expect(existsSync(join(dir, forked, "model-request.json"))).toBe(false);
    expect(existsSync(join(dir, id, "model-request.json"))).toBe(true);
    Session.load(dir, forked).append({ role: "user", content: [{ type: "text", text: "solo nel fork" }] } as never);
    expect(Session.load(dir, id).history().length).toBe(2);
    expect(listSessions(dir).map((s) => s.id).sort()).toEqual([id, forked].sort());
  });

  test("il fork di una sessione archiviata torna visibile", () => {
    const { dir, id } = seeded();
    archiveSession(dir, id);
    expect(listSessions(dir).map((s) => s.id)).toEqual([]);
    const forked = forkSession(dir, id);
    expect(listSessions(dir).map((s) => s.id)).toEqual([forked]);
  });

  test("errori chiari per sessioni inesistenti o id gia' usati", () => {
    const { dir, id } = seeded();
    expect(() => forkSession(dir, "s-inesistente")).toThrow(SessionForkError);
    expect(() => archiveSession(dir, "s-inesistente")).toThrow(SessionForkError);
    expect(() => forkSession(dir, id, id)).toThrow(SessionForkError);
    expect(existsSync(join(dir, `${id}.jsonl`))).toBe(true);
  });
});
