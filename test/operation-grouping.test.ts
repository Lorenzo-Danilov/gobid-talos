import { test } from "node:test";
import assert from "node:assert/strict";
import { joinsOthers, liveRows, repeatedOperations, type GroupedOperation } from "../src/tui/operation-grouping.js";

const adjacent = (entries: readonly GroupedOperation[]) => entries.map((entry, index) => ({ entry, start: index * 3, end: index * 3 + 1 }));

test("routine operations share a row at the low level, what the person must see stays apart", () => {
  for (const tool of ["terminal_read", "terminal_write", "browser_open", "browser_screenshot", "wait", "process_stop"]) {
    assert.equal(joinsOthers({ tool }, "low"), true, tool); assert.equal(joinsOthers({ tool }, "medium"), false, tool);
  }
  for (const tool of ["edit_file", "write_file", "ask_user", "terminal_handover", "memory_save", "team_say", "vault_request", "agent"]) assert.equal(joinsOthers({ tool }, "low"), false, tool);
  assert.equal(joinsOthers({ tool: "mcp_manage", input: { action: "inspect" } }, "low"), true); assert.equal(joinsOthers({ tool: "mcp_manage", input: { action: "remove" } }, "low"), false);
  assert.equal(joinsOthers({ tool: "workspace_sessions", input: {} }, "low"), true); assert.equal(joinsOthers({ tool: "workspace_sessions", input: { action: "send" } }, "low"), false);
});

test("any other tool joins only when it is called again with nothing in between", () => {
  const calls = [{ tool: "mcp__dokploy__run" }, { tool: "mcp__dokploy__list" }, { tool: "mcp__altro__run" }, { tool: "sonda" }, { tool: "sonda" }, { tool: "edit_file" }, { tool: "edit_file" }];
  const together = repeatedOperations(adjacent(calls), () => true);
  assert.deepEqual(calls.map(call => together.has(call)), [true, true, false, true, true, false, false]);
  assert.equal(repeatedOperations(adjacent(calls), () => false).size, 0);
});

test("identical operations in a row are counted, errors and different ones keep their row", () => {
  const look = (wait: number, state = "ok") => ({ tool: "browser_read", input: { page: "uno", wait_ms: wait }, state });
  const calls: GroupedOperation[] = [{ tool: "bash", input: { command: "ls" } }, look(1), look(2), look(3, "error"), look(4), look(5, "running")];
  const rows = calls.map((_, index) => index);
  assert.deepEqual([...liveRows(rows, row => calls[row], 6).times], [[5, 2], [3, 1], [2, 2], [0, 1]]);
  const short = liveRows(rows, row => calls[row], 2);
  assert.deepEqual([...short.times], [[5, 2], [3, 1]]); assert.equal(short.hidden, 3);
});

test("everything done in the same terminal is one row, without counting how often it was looked at", () => {
  const step = (tool: string, id: string, state = "ok"): GroupedOperation => ({ tool, input: { id }, state });
  const opened: GroupedOperation = { tool: "terminal_open", input: { command: "bash" }, output: "shell1 [in corso] bash\n80x24", state: "ok" };
  const calls = [opened, step("terminal_read", "shell1"), step("terminal_write", "shell1"), step("terminal_read", "shell2"), step("terminal_read", "shell2"), step("terminal_read", "shell1"), step("terminal_read", "shell1", "error")];
  const rows = calls.map((_, index) => index), live = liveRows(rows, row => calls[row], 6);
  assert.deepEqual([...live.times], [[6, 1], [5, 1], [4, 1], [2, 1]]);
  assert.deepEqual([...live.terminals], [[5, [5]], [4, [3, 4]], [2, [0, 1, 2]]]);
  assert.equal(liveRows(rows, row => calls[row], 2).hidden, 2);
});
