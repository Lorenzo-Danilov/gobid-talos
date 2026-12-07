import { test } from "node:test";
import assert from "node:assert/strict";
import { makeSink, type InputControl } from "../src/tui/repl.js";
import { loadedSkill, skillPreview } from "../src/tui/skill-transcript.js";
import type { TuiTheme } from "../src/tui/branding.js";
import type { ToolCallPart } from "../src/core/types.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const theme = new Proxy({}, { get: () => (text: string) => text }) as TuiTheme;
const call = (name: string, input: ToolCallPart["input"]): ToolCallPart => ({ type: "tool_call", id: "skill", name, input });

test("skill reads recognize Windows and POSIX paths without misclassifying ordinary files", () => {
  assert.equal(loadedSkill(call("skill_load", { name: "gobidgroup-ops" })), "gobidgroup-ops");
  assert.equal(loadedSkill(call("read_file", { path: "C:\\project\\skills\\gobidgroup-ops\\SKILL.md" })), "gobidgroup-ops");
  assert.equal(loadedSkill(call("read_file", { path: "/skills/pdf/SKILL.md" })), "pdf");
  assert.equal(loadedSkill(call("read_file", { path: "/skills/pdf/README.md" })), undefined);
  assert.equal(loadedSkill(call("gobidgroup_skill", { skills: ["pdf"], load: false })), undefined);
  assert.equal(loadedSkill(call("bash", { command: "Get-Content -Encoding UTF8 -LiteralPath 'C:\\skills\\gobidgroup-ops\\SKILL.md'" })), "gobidgroup-ops");
  assert.equal(loadedSkill(call("bash", { command: "cat /skills/pdf/SKILL.md" })), "pdf");
  assert.equal(loadedSkill(call("bash", { command: "cat /skills/pdf/SKILL.md; echo more" })), undefined);
});

test("successful skill reads show Explored and retain the full result only in review", () => {
  const lines: string[] = [];
  const review = new ReviewStore(); review.begin("skill");
  const ctl = { review, write: (text: string) => lines.push(...text.trimEnd().split("\n")),
    logLength: () => lines.length, getLogLine: (index: number) => lines[index],
    setLogLine: (index: number, text: string) => { lines[index] = text; },
    setStatus: () => {}, setTokens: () => {} } as unknown as InputControl;
  const sink = makeSink(theme, () => 100, process.cwd(), {}, ctl);
  const start = { type: "tool_call" as const, call: call("skill_load", { name: "gobidgroup-ops" }) };
  const finish = { type: "tool_result" as const, result: { type: "tool_result" as const, callId: "skill", output: "PRIVATE_SKILL_BODY\n".repeat(100) } };
  review.record(start); sink(start); review.record(finish); sink(finish);
  const text = lines.join("\n");
  assert.match(text, /Esplorato/); assert.match(text, /Lettura SKILL.md \(gobidgroup-ops skill\)/);
  assert.doesNotMatch(text, /PRIVATE_SKILL_BODY|SkillLoad/);
  assert.ok(review.entries().some(entry => entry.output === finish.result.output));
  sink({ type: "tool_call", call: call("skill_load", { name: "missing" }) });
  sink({ type: "tool_result", result: { type: "tool_result", callId: "skill", output: "skill sconosciuta: missing" } });
  assert.match(lines.join("\n"), /Errore/);
  assert.match(lines.join("\n"), /skill sconosciuta: missing/);
});

test("skill previews fit narrow terminals and errors remain visible", () => {
  for (const columns of [20, 40, 80]) {
    const rows = skillPreview("a-very-long-skill-name".repeat(5), theme, columns, "error");
    assert.match(plainText(rows[0]!), /Errore/);
    for (const row of rows) assert.ok(terminalWidth(row) < columns);
  }
});
