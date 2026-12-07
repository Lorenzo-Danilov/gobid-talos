import { test } from "node:test";
import assert from "node:assert/strict";
import { discoveryNotice, discoveryNoticeText, discoverySubject } from "../src/tui/discovery-notice.js";
import { terminalWidth } from "../src/tui/terminal-text.js";

test("tool discovery becomes a centered gray notice naming the requested tools", () => {
  const call = { input: { capabilities: ["process.run", "files.edit"] } };
  const text = discoveryNoticeText(call);
  assert.match(text, /process\.run, files\.edit$/);
  const row = discoveryNotice(call, 80, value => "<" + value + ">");
  const left = row.length - row.trimStart().length;
  const right = 80 - left - terminalWidth(row.trimStart());
  assert.ok(Math.abs(left - right) <= 3, `centered: left ${left} right ${right}`);
  assert.ok(row.trimStart().startsWith("<") && row.endsWith(">"));
});

test("discovery subject covers names, namespace and empty requests", () => {
  assert.equal(discoverySubject({ names: ["read_file"] }), "read_file");
  assert.equal(discoverySubject({ namespace: "files" }), "files");
  assert.equal(discoverySubject({}), "");
  assert.doesNotMatch(discoveryNoticeText({ input: {} }), /·/);
  assert.notEqual(discoveryNoticeText({ input: {} }, "failed"), discoveryNoticeText({ input: {} }));
});

test("a long discovery notice fits the conversation width", () => {
  const row = discoveryNotice({ input: { names: Array.from({ length: 30 }, (_, i) => "tool_" + i) } }, 40, value => value);
  assert.ok(terminalWidth(row) <= 40);
});
