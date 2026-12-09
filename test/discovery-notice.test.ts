import { test } from "node:test";
import assert from "node:assert/strict";
import { discoveryMissing, discoveryNotice, discoveryNoticeText, discoverySubject } from "../src/tui/discovery-notice.js";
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

test("a partial discovery names the tools read and only the missing ones, never a total failure", () => {
  const call = { input: { capabilities: ["web.search", "web.fetch"] } };
  const output = JSON.stringify({ status: "partial", contracts: [{ name: "web_fetch" }], unknown_capabilities: ["web.search"] });
  const missing = discoveryMissing(output);
  assert.deepEqual(missing, ["web.search"]);
  const text = discoveryNoticeText(call, "partial", missing!);
  assert.equal(text, discoveryNoticeText({ input: { capabilities: ["web.fetch"] } }) + " · " + discoveryNoticeText({ input: {} }, "partial", ["web.search"]).split(" · ").pop());
  assert.match(text, /web\.fetch/);
  assert.doesNotMatch(text.split(" · ").slice(0, -1).join(" · "), /web\.search/);
  assert.notEqual(text, discoveryNoticeText(call, "failed"));
  for (const value of [JSON.stringify({ status: "unavailable", contracts: [], unknown_capabilities: ["x"] }),
    JSON.stringify({ status: "partial", contracts: [{ name: "a" }], next_offset: 5 }), "not json"]) {
    assert.equal(discoveryMissing(value), null);
  }
});

test("discovery output that is not text is ignored", () => {
  for (const value of [undefined, null, 42, { status: "partial" }]) assert.equal(discoveryMissing(value), null);
});
