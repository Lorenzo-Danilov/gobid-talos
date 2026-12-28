import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePullRequest, repositoryOf, runCommand, type CommandRunner } from "../src/core/pr-target.js";
import { codeReviewInput } from "../src/tui/code-review-command.js";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
function repo(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "review-target-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "main"); git(root, "config", "user.email", "t@example.com"); git(root, "config", "user.name", "t");
  const put = (path: string, text: string) => { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, path), text); };
  const commit = (path: string, text: string) => { put(path, text); git(root, "add", "."); git(root, "commit", "-q", "-m", path); };
  return { root, put, commit };
}
const input = async (args: string, cwd: string, command?: CommandRunner) => { const outcome = await codeReviewInput(args, cwd, command); assert.ok("input" in outcome, JSON.stringify(outcome)); return outcome.input; };

test("paths and notes are not taken for a git comparison", async t => {
  const { root, put, commit } = repo(t);
  commit("src/a.ts", "1"); commit("docs/b.md", "1"); put("src/a.ts", "2"); put("docs/b.md", "2"); put("src/nuovo.ts", "1");
  const one = await input("src guarda bene i permessi", root);
  assert.match(one, /- src\/a\.ts[\s\S]*- src\/nuovo\.ts/); assert.doesNotMatch(one, /- docs\/b\.md/);
  assert.match(one, /Indicazioni di chi ha chiesto la review: guarda bene i permessi/);
  assert.match(await input("controlla gli errori", root), /- docs\/b\.md[\s\S]*Indicazioni.*controlla gli errori/);
  assert.match(await input("HEAD~1 docs", root), /git diff HEAD~1[\s\S]*- docs\/b\.md/);
  assert.match(await input("a.ts", join(root, "src")), /- src\/a\.ts/);
  const typo = await codeReviewInput("mian", root);
  assert.ok("error" in typo); assert.match(typo.error, /mian non e' un ramo/);
});

test("a GitLab merge request is compared and commented on its own service", async t => {
  const { root, commit } = repo(t), remote = mkdtempSync(join(tmpdir(), "review-remote-")); t.after(() => rmSync(remote, { recursive: true, force: true }));
  git(remote, "init", "-q", "--bare"); git(root, "remote", "add", "origin", "git@gitlab.example.com:Gruppo/Sotto/app.git"); git(root, "config", `url.${remote}.insteadOf`, "git@gitlab.example.com:Gruppo/Sotto/app.git");
  commit(".gitlab-ci.yml", "x"); git(root, "push", "-q", "origin", "main"); const base = git(root, "rev-parse", "HEAD");
  git(root, "checkout", "-q", "-b", "uno"); commit("uno.ts", "1"); const head = git(root, "rev-parse", "HEAD");
  git(root, "push", "-q", "origin", "HEAD:refs/merge-requests/5/head"); git(root, "checkout", "-q", "main");
  const calls: string[] = [], command: CommandRunner = async (file, args, cwd) => {
    if (file !== "glab") return runCommand(file, args, cwd);
    calls.push(args.join(" "));
    return args[0] === "api" ? "[]" : JSON.stringify({ iid: 5, project_id: 42, title: "Uno", web_url: "https://gitlab.example.com/Gruppo/Sotto/app/-/merge_requests/5", target_branch: "main", source_branch: "uno", sha: head, diff_refs: { base_sha: base, start_sha: base, head_sha: head } });
  };
  const text = await input("5 --comment --stack attenti ai segreti", root, command);
  assert.match(text, /- uno\.ts/); assert.match(text, /glab api --hostname gitlab\.example\.com --method POST projects\/42\/merge_requests\/<numero>\/discussions/);
  assert.ok(text.includes(`head ${head}`)); assert.match(text, /attenti ai segreti/); assert.doesNotMatch(text, /gh api/);
  assert.match(calls[1]!, /source_branch=main/);
  await input("https://gitlab.example.com/Gruppo/Sotto/app/-/merge_requests/5", root, command);
  assert.match(calls.at(-1)!, /mr view 5 --repo https:\/\/gitlab\.example\.com\/gruppo\/sotto\/app/);
  assert.deepEqual(parsePullRequest("https://gitlab.com/a/b/-/merge_requests/9/diffs"), { number: 9, repository: "gitlab.com/a/b", service: "gitlab" });
  assert.equal(repositoryOf("https://gitlab.com/a/b/c.git"), "gitlab.com/a/b/c");
});
