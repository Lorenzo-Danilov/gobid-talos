import { normalizeMcpToolResult, textFromMcpToolResult } from "../src/mcp/protocol.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { bashTool } from "../src/tools/builtin.js";
import type { ToolContext } from "../src/core/types.js";

function ctx(kingdom: boolean, isolated = false): ToolContext {
  const base: ToolContext = {
    cwd: tmpdir(),
    signal: new AbortController().signal,
    confirm: async () => true,
  } as ToolContext;
  return kingdom ? { ...base, kingdom: { id: "kw1", self: "vassallo-a", isolated } } : base;
}

const MUTATING = [
  "git add -A",
  "git commit -m 'x'",
  "git push origin main",
  "git reset --hard HEAD",
  "git checkout .",
  "git stash",
  "git clean -fd",
  "cd repo && git add -A && git commit -m y",
];

const READONLY = ["git status", "git diff", "git log --oneline -5", "git show HEAD"];

test("git-guard: un collaboratore NON puo' eseguire git che muta", async () => {
  for (const cmd of MUTATING) {
    const out = await bashTool.handler({ command: cmd }, ctx(true));
    assert.match(errorText(out), /BLOCCATO mentre lavori in squadra/, `doveva bloccare: ${cmd}`);
  }
});

test("kingdom git-guard: git di sola lettura resta permesso al vassallo", async () => {
  for (const cmd of READONLY) {
    const out = await bashTool.handler({ command: cmd }, ctx(true));
    assert.doesNotMatch(textFromMcpToolResult(normalizeMcpToolResult(out)), /BLOCCATO mentre lavori in squadra/, `non doveva bloccare: ${cmd}`);
  }
});

test("kingdom git-guard: in modalita' ISOLATA (worktree) il git che muta e' permesso", async () => {
  const out = await bashTool.handler({ command: "git status" }, ctx(true, true));
  assert.doesNotMatch(textFromMcpToolResult(normalizeMcpToolResult(out)), /BLOCCATO mentre lavori in squadra/);
  const out2 = await bashTool.handler({ command: "git add -A" }, ctx(true, true));
  assert.doesNotMatch(textFromMcpToolResult(normalizeMcpToolResult(out2)), /BLOCCATO mentre lavori in squadra/);
});

test("kingdom git-guard: fuori dallo swarm il git che muta passa (nessun blocco)", async () => {
  const out = await bashTool.handler({ command: "git status" }, ctx(false));
  assert.doesNotMatch(textFromMcpToolResult(normalizeMcpToolResult(out)), /BLOCCATO mentre lavori in squadra/);
});
function errorText(value: unknown): string {
  const result = normalizeMcpToolResult(value);
  assert.equal(result.isError, true);
  return textFromMcpToolResult(result);
}
