import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bashTool, waitTool } from "../src/tools/builtin.js";
import { checkCommand } from "../src/tools/command-checks.js";
import { modProcessSpawn } from "../src/tools/mod-process-stream.js";
import { monitorTool } from "../src/tools/monitor.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { modProcessRun } from "../src/tools/mod-process.js";
import { largestExpansion, maxCommandBytes, MAX_EXPANDED_CHARS, oversizedCommand } from "../src/tools/command-size.js";
import { removalFolders, UNKNOWN_FOLDER } from "../src/tools/removal-folder.js";
import { isolatedGitProblem } from "../src/tools/isolated-git-guard.js";
import type { ConfirmOrigin, ToolContext } from "../src/core/types.js";

const text = (value: unknown) => typeof value === "string" ? value : String((value as { output?: string }).output ?? "");
const ENV = { HOME: "/home/prova" };

test("le variabili che raddoppiano e gli intervalli enormi vengono fermati prima della conferma", async () => {
  const doubling = "a=xxxxxxxxxxxxxxxx\n" + "a=$a$a\n".repeat(30) + "echo $a";
  assert.ok(largestExpansion(doubling, {}) > MAX_EXPANDED_CHARS);
  assert.ok(largestExpansion("a=xxxxxxxxxxxxxxxx; for i in {1..40}; do a=\"$a$a\"; done; echo $a", {}) > MAX_EXPANDED_CHARS);
  assert.ok(largestExpansion("echo {1..99999}{1..9999}", {}) > MAX_EXPANDED_CHARS);
  for (const command of ["for i in {1..1000}; do echo $i; done", "echo '{1..99999999}{1..9999}'", "cat <<'E'\n{1..99999}{1..99999}\nE", "x=$x:$PATH; npm test", "for f in *.ts; do n=$n$f; done", "awk '{print $1}' a.txt"]) assert.equal(oversizedCommand(command, { PATH: "/bin" }), undefined, command);
  assert.match(oversizedCommand("echo " + "x".repeat(maxCommandBytes()), {}) ?? "", /il limite/);
  let asked = 0;
  const ctx = { cwd: tmpdir(), env: { ...process.env }, signal: new AbortController().signal, confirm: async () => { asked++; return true; } } as unknown as ToolContext;
  assert.match(text(await bashTool.handler({ command: doubling }, ctx)), /comando rifiutato/);
  await assert.rejects(async () => modProcessRun.handler({ argv: ["bash", "-c", doubling] }, ctx), /comando rifiutato/);
  assert.equal(asked, 0);
});

test("riconosce la cartella di una cancellazione ricorsiva", () => {
  const cases: readonly [string, readonly string[]][] = [
    ["rm -rf build", ["/lavoro/app"]], ["rm -r ./dist/old", ["/lavoro/app/dist"]], ["cd /tmp/x && rm -fr y", ["/tmp/x"]], ["cd sub; rm --recursive a", ["/lavoro/app/sub"]],
    ["rm -rf ~/scarti/a", ["/home/prova/scarti"]], ["rm -rf \"$HOME/a b\"", ["/home/prova"]], ["rm -rf $ALTRO/x", [UNKNOWN_FOLDER]], ["sudo rm -rf /srv/x /opt/y", ["/srv", "/opt"]],
    ["bash -c 'cd /a && rm -r b'", ["/a"]], ["find /srv/log -name '*.gz' -delete", ["/srv/log"]], ["find . -exec rm {} +", ["/lavoro/app"]], ["git clean -fd", ["/lavoro/app"]], ["ls | xargs rm -rf", [UNKNOWN_FOLDER]],
    ["rm a.txt", []], ["echo 'rm -rf x'", []], ["git clean -nd", []], ["npm run build", []],
  ];
  for (const [command, folders] of cases) assert.deepEqual(removalFolders(command, "/lavoro/app", "posix", ENV), folders, command);
  assert.deepEqual(removalFolders("Remove-Item -Recurse -Force build", "C:/app", "other"), ["C:/app"]);
  assert.deepEqual(removalFolders("Get-ChildItem", "C:/app", "other"), []);
});

test("la conferma riceve la cartella senza cambiare il testo del comando", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-removal-")); t.after(() => rmSync(cwd, { recursive: true, force: true })); mkdirSync(join(cwd, "a"));
  const seen: { detail: string; origin?: ConfirmOrigin }[] = [];
  const ctx = { cwd, env: { ...process.env }, signal: new AbortController().signal, confirm: async (_action: string, detail: string, _signal?: AbortSignal, origin?: ConfirmOrigin) => { seen.push({ detail, ...(origin ? { origin } : {}) }); return false; } } as unknown as ToolContext;
  await bashTool.handler({ command: "rm -rf a" }, ctx); await bashTool.handler({ command: "ls" }, ctx);
  assert.equal(seen[0]!.detail, "rm -rf a"); assert.deepEqual(seen[0]!.origin?.folders, [cwd]); assert.equal(seen[1]!.origin, undefined);
});

test("in una copia isolata i rami condivisi e le altre copie non si toccano", async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-isolated-git-"))), main = join(root, "main"), copy = join(root, "copia"), foreign = join(root, "altro");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=prova", "-c", "user.email=prova@example.test", ...args], { cwd, stdio: "pipe" });
  mkdirSync(main); git(main, "init", "-q", "-b", "principale"); writeFileSync(join(main, "a.txt"), "a"); git(main, "add", "."); git(main, "commit", "-qm", "uno"); git(main, "branch", "condiviso");
  git(main, "worktree", "add", "-q", "-b", "mio", copy); mkdirSync(join(copy, "sub")); mkdirSync(foreign); git(foreign, "init", "-q");
  const check = (command: string, cwd = copy) => isolatedGitProblem(command, copy, cwd, ENV);
  for (const command of ["git branch -f condiviso HEAD", "git branch -D condiviso", "git branch -m condiviso x", "git update-ref refs/heads/condiviso HEAD", "git checkout condiviso", "git switch condiviso", "git checkout -B condiviso", "git switch -C condiviso",
    "git push . HEAD:condiviso", "git push " + main + " HEAD:condiviso", "git push --force origin HEAD:condiviso", "git push origin +HEAD:principale", "git push origin :condiviso", "git push -f origin principale", "git fetch . mio:condiviso", "git fetch origin main:principale",
    "git rebase --update-refs principale", "git rebase principale condiviso", "git stash", "git stash pop", "git worktree remove " + main, "git gc", "git reflog expire --all", "git tag -d v1", "git config user.name x", "git remote set-url origin x",
    "git -C " + main + " reset --hard", "cd " + main + " && git add -A", "(cd ../main && git commit -m x)", "GIT_DIR=" + main + "/.git git commit -m x", "export GIT_DIR=../main/.git; git commit -m x", "git --git-dir=" + main + "/.git commit -m x",
    "bash -c 'cd ../main; git reset --hard'", "git -c alias.x='branch -f condiviso' x", "cd \"$DOVE\" && git commit -m x", "npm test && sudo git branch -D condiviso", "git filter-branch"]) assert.match(check(command) ?? "", /BLOCCATO/, command);
  for (const command of ["git add -A && git commit -m 'fine; git branch -D condiviso'", "git status", "git log condiviso", "git -C " + main + " log -3", "git rebase principale", "git rebase --onto principale HEAD~1", "git reset --hard HEAD~1", "git reset --hard condiviso", "git merge condiviso", "git cherry-pick condiviso", "git checkout -b nuovo", "git switch -c nuovo", "git checkout condiviso -- a.txt", "git checkout .", "git checkout -- a.txt", "git restore a.txt", "git clean -fd",
    "git push -u origin mio", "git push --force-with-lease origin mio", "git push --force-with-lease", "git push -f origin HEAD", "git branch", "git branch --list", "git branch -a", "git stash list", "git worktree list", "git config user.name", "git config --get user.name", "git remote -v", "git fetch origin", "git fetch origin condiviso", "git pull --rebase", "cd sub && git add .", "git tag v2", "git tag", "git -C " + foreign + " commit -m x", "cd " + foreign + " && git add -A", "echo git branch -D condiviso", "npm run build"]) assert.equal(check(command), undefined, command);
  let asked = 0;
  const ctx = { cwd: copy, env: { ...process.env }, signal: new AbortController().signal, kingdom: { id: "k", self: "a", isolated: true }, confirm: async () => { asked++; return true; } } as unknown as ToolContext;
  assert.match(text(await bashTool.handler({ command: "git branch -f condiviso HEAD" }, ctx)), /BLOCCATO/);
  await assert.rejects(async () => modProcessRun.handler({ argv: ["git", "branch", "-D", "condiviso"] }, ctx), /BLOCCATO/);
  assert.match(text(await waitTool.handler({ until: "git branch -D condiviso" }, ctx)), /BLOCCATO/);
  await assert.rejects(async () => modProcessSpawn.handler({ argv: ["git", "branch", "-D", "condiviso"] }, { ...ctx, sessionId: "s" }), /BLOCCATO/);
  const tools = new ToolRegistry(); tools.register(bashTool);
  await assert.rejects(async () => monitorTool.handler({ command: "git branch -D condiviso" }, { ...ctx, sessionId: "s", tools }), /BLOCCATO/);
  assert.equal(asked, 0);
  assert.doesNotMatch(text(await bashTool.handler({ command: "git branch -D condiviso" }, { ...ctx, cwd: main, kingdom: undefined } as ToolContext)), /BLOCCATO/);
});

test("un comando malformato non fa mai cadere i controlli", () => {
  const ctx = { cwd: tmpdir(), env: ENV, kingdom: { id: "k", self: "a", isolated: true } } as unknown as ToolContext;
  const pieces = ["'", '"', "`", "$(", "${", "$((", "<<EOF", "<<", ">", "<(", "(", ")", "{", "}", "\\", "\n", ";", "&&", "|", "#", "$", "~", "git -C", "git -c", "git push --repo=", "env -C", "cd", "eval", "bash -c", "find", "rm -rf", "{1..9}", "{a,", "=", "a=$a", " "];
  for (const command of ["", ...pieces, "(".repeat(5000), "$(".repeat(3000), "eval ".repeat(200) + "x"]) for (const kind of ["posix", "powershell"] as const) assert.doesNotThrow(() => checkCommand(command, ctx, tmpdir(), kind), JSON.stringify(command.slice(0, 40)));
  let seed = 7; const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed; };
  for (let round = 0; round < 3000; round++) { const command = Array.from({ length: 1 + next() % 12 }, () => pieces[next() % pieces.length]).join(next() % 2 ? " " : ""); assert.doesNotThrow(() => checkCommand(command, ctx, tmpdir(), "posix"), command); }
  const started = Date.now(); checkCommand("echo " + "\"a$b\" ".repeat(15_000), ctx, tmpdir(), "posix"); checkCommand("$(".repeat(40_000), ctx, tmpdir(), "posix"); assert.ok(Date.now() - started < 3000);
});
