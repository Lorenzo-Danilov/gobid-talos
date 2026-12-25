import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadedSkills, shortenedSkillsNote } from "../src/core/compaction-skills.js";
import { compactNow } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { ToolRegistry } from "../src/tools/registry.js";
import type { Message } from "../src/core/types.js";

const user = (text: string): Message => ({ role: "user", content: [{ type: "text", text }] });
const load = (id: string, name: string, tool = "skill_load", isError = false): Message[] => [
  { role: "assistant", content: [{ type: "tool_call", id, name: tool, input: { name } }] },
  { role: "tool", content: [{ type: "tool_result", callId: id, output: `# Skill: ${name}\n\nistruzioni`, isError }] },
];

test("riconosce le skill caricate dal modello, da un programma o dall'utente", () => {
  assert.deepEqual(loadedSkills([...load("1", "deploy"), ...load("2", "vendite:offerta", "execute"), user("# Skill: revisione\n\ntesto\n# Skill: finta"),
    ...load("3", "fallita", "skill_load", true), ...load("4", "da-file", "read_file"), { role: "assistant", content: [{ type: "text", text: "# Skill: citata" }] }]),
  ["deploy", "vendite:offerta", "revisione"]);
});

test("segnala solo le skill non piu' intere e ricorda quelle gia' segnalate", () => {
  const first = shortenedSkillsNote([...load("1", "deploy"), ...load("2", "test")], load("3", "test"));
  assert.match(first, /\["deploy"\]/);
  assert.match(first, /skill_load/);
  const second = shortenedSkillsNote(load("4", "altra"), [], "riassunto\n\n" + first);
  assert.match(second, /\["altra","deploy"\]/);
  assert.equal(shortenedSkillsNote([], load("5", "deploy"), first), "");
  assert.equal(shortenedSkillsNote([user("ciao")], []), "");
  assert.equal(shortenedSkillsNote([], [], '[SKILL_ACCORCIATE]\n["a b\\n",3]\n'), "");
});

test("la compattazione vera mette l'avviso nel riassunto che resta in chat", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "talos-compaction-skills-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = buildConfig({ cwd: dir, env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CTX_LEARN: "0", TALOS_ROOM_COMPACT: "never" } as NodeJS.ProcessEnv });
  const session = Session.create(config.sessionDir, "s-skill");
  for (const message of [user("prepara il rilascio ".repeat(80)), ...load("1", "deploy"), { role: "assistant", content: [{ type: "text", text: "fatto ".repeat(200) }] } as Message, user("continua ".repeat(200)), { role: "assistant", content: [{ type: "text", text: "ok ".repeat(200) }] } as Message]) session.append(message);
  const deps = { provider: { id: "finto", models: [], complete: async () => ({ text: "RIASSUNTO.", toolCalls: [], stopReason: "end" as const }) }, tools: new ToolRegistry(), session, confirm: async () => true,
    config: { ...config, system: "Base", contextWindow: 8_000, compaction: { ...config.compaction, keepRecentTokens: 1, perRoom: false } } };
  assert.ok(await compactNow(deps, new AbortController().signal, () => {}));
  assert.match(session.lastCompaction!.summary, /^RIASSUNTO\.[\s\S]*\[SKILL_ACCORCIATE\]\n\["deploy"\]/);
});
