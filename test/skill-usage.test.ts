import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../src/core/session.js";
import type { Skill } from "../src/skills/skills.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { skillUsage, skillWeight, skillWeightText } from "../src/tui/skill-usage.js";

const skill = (extra: Partial<Skill> = {}): Skill => ({ name: "review", description: "Reviews a change", path: "/s/review/SKILL.md", body: "x".repeat(4000), allowedTools: null, disableModelInvocation: false, ...extra });

test("the weight separates what is always in context from what is loaded on use", () => {
  assert.equal(skillWeight(skill()).loaded, 1000);
  assert.equal(skillWeight(skill()).listed, Math.ceil('  <skill name="review">Reviews a change</skill>'.length / 4));
  assert.equal(skillWeight(skill({ disableModelInvocation: true })).listed, 0);
});

test("uses are counted once per chat, from the model and from the person, and quoted text does not count", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-skill-usage-"));
  const byModel = Session.create(dir, "one"), byPerson = Session.create(dir, "two"), quoted = Session.create(dir, "three");
  for (const id of ["a", "b"]) {
    byModel.append({ role: "assistant", content: [{ type: "tool_call", id, name: "skill_load", input: { name: "review" } }] });
    byModel.append({ role: "tool", content: [{ type: "tool_result", callId: id, output: "# Skill: review\n\nDo it" }] });
  }
  byPerson.append({ role: "user", content: [{ type: "text", text: "# Skill: review\n\nDo it" }] });
  quoted.append({ role: "assistant", content: [{ type: "text", text: "# Skill: review" }] });
  const uses = await skillUsage(dir);
  assert.deepEqual([...uses], [["review", 2]]);
  assert.deepEqual([...await skillUsage(join(dir, "missing"))], []);
  const original = getLanguage();
  try {
    setLanguage("en");
    assert.match(skillWeightText(skill(), uses), /^\d+ tokens always, 1\.000 when used · used in 2 chats$/);
    assert.match(skillWeightText(skill({ name: "other" }), uses), /not used/); assert.doesNotMatch(skillWeightText(skill()), /used in|not used/);
  } finally { setLanguage(original); }
});
