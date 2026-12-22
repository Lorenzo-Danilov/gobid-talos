import { test } from "node:test";
import assert from "node:assert/strict";
import { SessionNamingNotice } from "../src/tui/session-naming-notice.js";
import { plainText } from "../src/tui/terminal-text.js";

test("session naming animates, reveals the title, then disappears", () => {
  let refreshes = 0;
  const notice = new SessionNamingNotice(() => refreshes++);
  const start = Date.now();
  try {
    notice.show("Repair Git icons");
    assert.equal(plainText(notice.line()), "Do un titolo alla chat");
    assert.equal(notice.lines().length, 1);
    assert.doesNotMatch(plainText(notice.line()), /[\u25cf\u00b7◆■]/);
    assert.notEqual(notice.line(start + 200), notice.line(start + 400));
    assert.equal(notice.line(start + 1000), "Repair Git icons");
    assert.equal(notice.line(start + 6000), "");
    assert.ok(refreshes > 0);
  } finally { notice.clear(); }
});

test("switching chats clears the previous naming notice", () => {
  const notice = new SessionNamingNotice(() => {});
  try {
    notice.show("First chat");
    notice.clear();
    assert.equal(notice.line(), "");
    notice.show("Second chat");
    assert.equal(notice.line(Date.now() + 1000), "Second chat");
  } finally { notice.clear(); }
});

test("naming stays animated until the model completes, then reveals its title", () => {
  const notice = new SessionNamingNotice(() => {});
  try {
    notice.start();
    assert.equal(plainText(notice.line(Date.now() + 15000)), "Do un titolo alla chat");
    notice.finish("Model chosen title");
    assert.equal(notice.line(), "Model chosen title");
    assert.equal(notice.line(Date.now() + 6000), "");
  } finally { notice.clear(); }
});
