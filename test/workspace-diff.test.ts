import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAIN_BRANCH, workspaceDiffs } from "../src/core/workspace-diff.js";
import { makeTheme } from "../src/tui/branding.js";
import { DiffScreen, diffText } from "../src/tui/diff-screen.js";
import { sliceCells } from "../src/tui/horizontal-scroll.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import type { TalosUiConfig } from "../src/core/config.js";

const env = { PATH: process.env.PATH, HOME: mkdtempSync(join(tmpdir(), "talos-diff-home-")), TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "talos-diff-config-")) };
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd, env, encoding: "utf8" });

function repository(prefix = "talos-diff-"): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  git(root, "init", "-q", "-b", "main");
  writeFileSync(join(root, "a.txt"), "uno\ndue\ntre\n");
  writeFileSync(join(root, "via.txt"), "addio\n");
  git(root, "add", "."); git(root, "commit", "-q", "-m", "base");
  return root;
}

test("each repository among the project and the added folders is read once", async () => {
  const first = repository(), second = repository(), plain = mkdtempSync(join(tmpdir(), "talos-diff-plain-"));
  mkdirSync(join(first, "sotto"));
  writeFileSync(join(first, "a.txt"), "uno\nDUE\ntre\n");
  writeFileSync(join(first, "nuovo è.txt"), "ciao\n");
  writeFileSync(join(second, "agg iunto.txt"), "in stage\n"); git(second, "add", "."); git(second, "rm", "-q", "via.txt");
  const diffs = await workspaceDiffs({ cwd: join(first, "sotto"), env, fsRoots: [first, second, plain] });
  assert.deepEqual(diffs.map(diff => diff.root), [first, second]);
  assert.equal(diffs[0]!.branch, "main");
  assert.deepEqual(diffs[0]!.files.map(file => [file.path, file.state, file.added, file.removed]), [["a.txt", "modified", 1, 1], ["nuovo è.txt", "untracked", 1, 0]]);
  assert.ok(diffs[0]!.files[0]!.lines.includes("+DUE"));
  assert.deepEqual(diffs[1]!.files.map(file => [file.path, file.state]), [["agg iunto.txt", "added"], ["via.txt", "deleted"]]);
  assert.deepEqual(await workspaceDiffs({ cwd: plain, env }), []);
});

test("the comparison with the main branch starts where the branch left it", async () => {
  const root = repository();
  git(root, "checkout", "-q", "-b", "lavoro"); writeFileSync(join(root, "a.txt"), "uno\nDUE\ntre\n"); git(root, "commit", "-q", "-am", "sul ramo");
  git(root, "checkout", "-q", "main"); writeFileSync(join(root, "altro.txt"), "di altri\n"); git(root, "add", "."); git(root, "commit", "-q", "-m", "dopo");
  git(root, "checkout", "-q", "lavoro"); writeFileSync(join(root, "via.txt"), "non salvato\n");
  const names = async (base?: string | typeof MAIN_BRANCH) => (await workspaceDiffs({ cwd: root, env }, undefined, base))[0]!;
  assert.deepEqual((await names()).files.map(file => file.path), ["via.txt"]);
  const all = await names(MAIN_BRANCH);
  assert.equal(all.base, "main"); assert.deepEqual(all.files.map(file => file.path), ["a.txt", "via.txt"]);
  assert.match(diffText([all]), /lavoro ← main/);
  for (const wrong of ["manca", "--output=x", "-h"]) {
    const missing = await names(wrong);
    assert.equal(missing.missingBase, true); assert.deepEqual(missing.files.map(file => file.path), ["via.txt"]);
  }
  git(root, "update-ref", "refs/remotes/origin/sviluppo", "lavoro"); git(root, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/sviluppo");
  const published = await names(MAIN_BRANCH);
  assert.equal(published.base, "origin/sviluppo"); assert.deepEqual(published.files.map(file => file.path), ["via.txt"]);
});

test("B switches between uncommitted changes and the main branch", async () => {
  const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK), asked: unknown[] = [];
  const row = { root: "/a", name: "a", branch: "x", truncated: false, files: [] };
  const screen = new DiffScreen([row], () => theme, async base => { asked.push(base); return [base ? { ...row, base: "main" } : row]; });
  for (const expected of [/x ← main/, /· x\s/]) {
    screen.key("b", { name: "b" }); await new Promise(resolve => setImmediate(resolve));
    assert.match(plainText(screen.render(90, 12)[0]!), expected);
  }
  assert.deepEqual(asked, [MAIN_BRANCH, undefined]);
});

test("a repository without commits shows its staged files", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-diff-empty-")));
  git(root, "init", "-q", "-b", "main"); writeFileSync(join(root, "primo.txt"), "x\n"); git(root, "add", ".");
  const [diff] = await workspaceDiffs({ cwd: root, env });
  assert.equal(diff!.error, undefined);
  assert.deepEqual(diff!.files.map(file => [file.path, file.state]), [["primo.txt", "added"]]);
});

test("programs set by the repository are never started", { skip: process.platform === "win32" }, async () => {
  const root = repository(), spy = join(mkdtempSync(join(tmpdir(), "talos-diff-spy-")), "eseguito"), script = join(root, ".git", "spia.sh");
  writeFileSync(join(root, ".gitattributes"), "*.txt diff=spia filter=spia\n"); git(root, "add", "."); git(root, "commit", "-q", "-m", "attributi");
  writeFileSync(script, `#!/bin/sh\necho "$0" >> "${spy}"\ncat\n`); chmodSync(script, 0o755);
  mkdirSync(join(root, ".git", "hooks"), { recursive: true });
  for (const [key, value] of [["diff.external", script], ["diff.spia.command", script], ["diff.spia.textconv", script], ["core.fsmonitor", script],
    ["filter.spia.clean", script], ["filter.spia.process", script], ["filter.spia.required", "true"], ["core.pager", script]]) git(root, "config", key!, value!);
  writeFileSync(join(root, "a.txt"), "uno\ncambiato\ntre\n");
  const index = readFileSync(join(root, ".git", "index"));
  const [diff] = await workspaceDiffs({ cwd: root, env: { ...env, GIT_EXTERNAL_DIFF: script, GIT_DIR: "/nonexistent" } });
  assert.equal(existsSync(spy), false);
  assert.equal(diff!.error, undefined);
  assert.ok(diff!.files.some(file => file.path === "a.txt" && file.lines.includes("+cambiato")));
  assert.deepEqual(readFileSync(join(root, ".git", "index")), index, "the index is not rewritten");
});

test("secrets, links, binaries and terminal controls are not shown", { skip: process.platform === "win32" }, async () => {
  const root = repository(), value = ["valore", "finto", "1234567890"].join("-"), token = "ghp_" + "A1b2C3d4E5f6".repeat(3);
  writeFileSync(join(root, ".env"), `CHIAVE=${value}\n`); git(root, "add", "-f", ".env"); git(root, "commit", "-q", "-m", "env");
  writeFileSync(join(root, ".env"), `CHIAVE=${value}-nuovo\nALTRO=${value}\n`);
  writeFileSync(join(root, "id_rsa"), value);
  writeFileSync(join(root, "nota.md"), `token ${token}\n\x1b[2Jschermo ${String.fromCodePoint(0x202e)}\n`);
  writeFileSync(join(root, "dati.bin"), Buffer.from([1, 0, 2]));
  const outside = join(mkdtempSync(join(tmpdir(), "talos-diff-out-")), "fuori"); writeFileSync(outside, value);
  symlinkSync(outside, join(root, "collegamento"));
  const diffs = await workspaceDiffs({ cwd: root, env });
  const text = diffText(diffs), file = (path: string) => diffs[0]!.files.find(item => item.path === path);
  assert.ok(!text.includes(value), "env values, keys and linked files stay hidden");
  assert.ok(!text.includes(token));
  assert.equal(file("id_rsa")?.hidden, "secret");
  assert.equal(file("dati.bin")?.hidden, "binary");
  assert.equal(file("collegamento")?.hidden, "link");
  assert.ok(!/[\x00-\x08\x0b-\x1f]/.test(text) && !text.includes(String.fromCodePoint(0x202e)));
  assert.match(text, /<U\+202E>/);
});

test("the host file policy decides what can be read", async () => {
  const root = repository(); writeFileSync(join(root, "a.txt"), "vietato\n"); writeFileSync(join(root, "b.txt"), "vietato\n");
  const [diff] = await workspaceDiffs({ cwd: root, env, filePolicy: { access: () => { throw new Error("no"); } } });
  assert.deepEqual(diff!.files.map(file => file.hidden), ["policy", "policy"]);
  assert.ok(!diffText([diff!]).includes("vietato"));
});

test("the screen has one tab per repository and scrolls long lines sideways", async () => {
  const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
  const repo = (name: string, line: string) => ({ root: "/" + name, name, branch: "main", truncated: false,
    files: [{ path: "x.ts", state: "modified" as const, added: 1, removed: 0, lines: ["@@ -1 +1 @@", "+" + line] }, { path: "y.ts", state: "added" as const, added: 0, removed: 0, lines: [] }] });
  const screen = new DiffScreen([repo("alfa", "a".repeat(100) + "FINE"), repo("beta", "corto")], () => theme);
  const view = () => screen.render(60, 14).map(plainText);
  for (const row of screen.render(60, 14)) assert.ok(terminalWidth(row) <= 60);
  assert.match(view()[0]!, /alfa/); assert.doesNotMatch(view().join("\n"), /FINE/);
  for (let i = 0; i < 20; i++) screen.scrollHorizontal(1);
  assert.match(view().join("\n"), /FINE/);
  screen.key("\t", { name: "tab" });
  assert.match(view()[0]!, /beta/); assert.match(view().join("\n"), /\+corto/);
  const column = view()[1]!.indexOf("alfa") + 1;
  assert.equal(screen.pointer(column, 2, true), true);
  assert.match(view()[0]!, /alfa/);
  assert.equal(screen.key("\x1b", { name: "escape" }), "close");
});

test("sideways slices keep wide characters and colours aligned", () => {
  assert.equal(plainText(sliceCells("abcdef", 2, 3)), "cde");
  assert.equal(plainText(sliceCells("a世界b", 2, 3)), " 界");
  assert.equal(terminalWidth(sliceCells("\x1b[31ma世界b\x1b[0m", 1, 3)), 3);
  assert.ok(sliceCells("\x1b[31mrosso", 2, 2).startsWith("\x1b[31m"));
});
