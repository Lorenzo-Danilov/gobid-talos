import { test } from "node:test";
import assert from "node:assert/strict";
import { gitSummary } from "../src/tui/repl.js";

test("gitSummary: riconosce i sottocomandi con target", () => {
  assert.equal(gitSummary("git push origin master"), "push origin master");
  assert.equal(gitSummary("git checkout -b feature"), "checkout feature");
  assert.equal(gitSummary("cd ../repo && git pull origin main"), "pull origin main");
});

test("gitSummary: sottocomandi senza target (no messaggio/heredoc)", () => {
  assert.equal(gitSummary("git add -A && git commit -m \"feat: x\""), "add");
  assert.equal(gitSummary("git status --short"), "status");
});

test("gitSummary: null se non e' git", () => {
  assert.equal(gitSummary("ls -la"), null);
  assert.equal(gitSummary("npm run build"), null);
});
