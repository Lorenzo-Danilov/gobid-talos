import { test } from "node:test";
import assert from "node:assert/strict";
import { catastrophicRemoval, guardDestructiveCommand } from "../src/core/destructive-guard.js";
import { guardPermissionMode } from "../src/core/permission-policy.js";
import { permissionDecision } from "../src/core/permission-rules.js";
import type { ToolCallPart } from "../src/core/types.js";

const home = "/home/utente";
const bash = (command: string): ToolCallPart => ({ type: "tool_call", id: "c1", name: "bash", input: { command } }) as unknown as ToolCallPart;

test("destructive-guard: rifiuta rm ricorsivo su radice, home e cartelle di sistema", () => {
  for (const command of ["rm -rf /", "rm -rf /*", "rm -fr ~", "rm -rf ~/", "rm -rf ~/*", "rm -r $HOME", "rm -rf ${HOME}/", "rm -rf /home/utente", "rm -rf /usr", "rm -Rf /etc/", "rm --recursive --force /var", "rm -rf /mnt/c", "rm -rf C:\\\\", "rm -rf -- /", "rm -rf '/'"]) {
    assert.ok(catastrophicRemoval(command, home), command);
  }
});

test("destructive-guard: vede rm dietro wrapper, catene e shell annidate", () => {
  for (const command of ["sudo rm -rf /", "cd /tmp && rm -rf ~", "echo ok; rm -rf /usr", "env A=1 rm -rf /", "timeout 10 rm -rf /etc", "find . | xargs rm -rf ~", "bash -c 'rm -rf /'", "sudo -u root rm -rf /var"]) {
    assert.ok(catastrophicRemoval(command, home), command);
  }
});

test("destructive-guard: lascia passare rimozioni mirate e comandi innocui", () => {
  for (const command of ["rm -rf ./build", "rm -rf node_modules", "rm -rf /tmp/progetto", "rm -rf ~/.cache/talos", "rm -rf $HOME/progetti/vecchio", "rm /tmp/file.txt", "rm ~/nota.txt", "echo rm -rf /", "git rm -r src/vecchio", "rm -rf /home/utente/progetti/x", "rm -rf \"$DIR\""]) {
    assert.equal(catastrophicRemoval(command, home), undefined, command);
  }
});

test("destructive-guard: blocca anche in bypass e con argv di process_run", () => {
  assert.throws(() => guardPermissionMode("bypassPermissions", bash("rm -rf /")), /rm ricorsivo/);
  const argv = { type: "tool_call", id: "c2", name: "process_run", input: { argv: ["rm", "-rf", "/"] } } as unknown as ToolCallPart;
  assert.throws(() => guardDestructiveCommand(argv, home), /rm ricorsivo/);
  assert.doesNotThrow(() => guardPermissionMode("bypassPermissions", bash("rm -rf ./dist")));
  assert.doesNotThrow(() => guardDestructiveCommand({ type: "tool_call", id: "c3", name: "read_file", input: { path: "/" } } as unknown as ToolCallPart, home));
});

test("permission-rules: una allow su rm non copre rm lanciato da xargs, timeout o find -exec", () => {
  const rules = { allow: ["Bash(rm *)", "Bash(xargs *)", "Bash(timeout *)", "Bash(find *)"], ask: [], deny: [] };
  for (const command of ["xargs rm -f", "timeout 5 rm -rf build", "find . -name '*.o' -delete", "find . -exec rm {} +"]) {
    assert.equal(permissionDecision(rules, bash(command), "/tmp", {}), "none", command);
  }
  assert.equal(permissionDecision(rules, bash("rm -f a.txt"), "/tmp", {}), "allow");
  assert.equal(permissionDecision(rules, bash("find . -name '*.ts'"), "/tmp", {}), "allow");
});
