import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatRoomRecord } from "../src/gobidgroup/room-memory.js";
import { buildContextFabric, contextFramePath } from "../src/gobidgroup/context-fabric.js";

export function legacySession(sessionDir: string, id: string, cwd: string): { frame: unknown; attachment: string } {
  mkdirSync(sessionDir, { recursive: true });
  const user = (text: string, ts: number, parentId: string | null, nid: string) =>
    JSON.stringify({ id: nid, parentId, message: { role: "user", content: [{ type: "text", text }] }, ts });
  writeFileSync(join(sessionDir, `${id}.jsonl`), [user("sistema il parser", 1, null, "n1"), user("continua", 2, "n1", "n2")].join("\n") + "\n");
  const event = (n: number) => JSON.stringify({ id: `E${n}`, type: "note.added", domain: "notes", subject: `nota-${n}`, summary: "s", body: "", terms: [], links: [], payload: {}, createdAt: n });
  writeFileSync(join(sessionDir, `${id}.memory.events.jsonl`), `${event(1)}\n${event(2)}\n`);
  const image = { type: "image" as const, data: "YWJj", mime: "image/png" };
  const room = formatRoomRecord("R1", [{ role: "user", content: [{ type: "text", text: "schermata" }, image] }], 1);
  const attachment = room.attachments![0]!.id;
  writeFileSync(join(sessionDir, `${id}.rooms.jsonl`), JSON.stringify(room) + "\n");
  mkdirSync(join(sessionDir, `${id}.rooms.jsonl.attachments`));
  writeFileSync(join(sessionDir, `${id}.rooms.jsonl.attachments`, `${attachment}.json`), JSON.stringify(image));
  for (const dir of ["timing", "usage", "context-fabric", join("tool-outputs", id)]) mkdirSync(join(sessionDir, dir), { recursive: true });
  writeFileSync(join(sessionDir, "timing", `${id}.jsonl`), JSON.stringify({ version: 1, runId: "r", at: 1, event: "run_start" }) + "\n");
  writeFileSync(join(sessionDir, "usage", `${id}.jsonl`), JSON.stringify({ id: "u1", sessionId: id, model: "m/x", providerId: "m", at: 1, usage: { inputTokens: 3, outputTokens: 4 } }) + "\n");
  writeFileSync(join(sessionDir, "tool-outputs", id, "tr1.txt"), "output storico");
  writeFileSync(join(sessionDir, "tool-outputs", id, "index.json"), JSON.stringify({ version: 1, nextSeq: 2, entries: { c1: { id: "tr1", callId: "c1", name: "bash", chars: 14, at: 1 } } }));
  writeFileSync(join(sessionDir, "project-x.tuner.json"), "{}");
  const scratch = mkdtempSync(join(tmpdir(), "talos-frame-"));
  const frame = buildContextFabric({ sessionDir: scratch, frameId: id, memoryScopeId: id, cwd, selection: "debug", userText: "sistema il parser", now: 1_000 }).frame;
  writeFileSync(contextFramePath(sessionDir, id), JSON.stringify(frame));
  return { frame, attachment };
}

