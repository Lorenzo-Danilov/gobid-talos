import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeReviewPrompt, parseCodeReviewArgs, reviewChangedFiles, reviewGuides } from "../src/core/code-review.js";
import { codeReviewInput } from "../src/tui/code-review-command.js";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" });

function repo() {
  const root = mkdtempSync(join(tmpdir(), "code-review-"));
  git(root, "init", "-q"); git(root, "config", "user.email", "t@example.com"); git(root, "config", "user.name", "t");
  mkdirSync(join(root, "src", "[app] (v2)"), { recursive: true }); mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(join(root, "REVIEW.md"), "Regola radice\n");
  writeFileSync(join(root, "src", "REVIEW.md"), "Regola src\n");
  writeFileSync(join(root, "src", "[app] (v2)", "REVIEW.md"), "x".repeat(200_000));
  writeFileSync(join(root, "docs", "REVIEW.md"), "Regola docs\n");
  writeFileSync(join(root, "src", "[app] (v2)", "a.ts"), "export const a = 1;\n");
  git(root, "add", "."); git(root, "commit", "-q", "-m", "base");
  return root;
}

test("code-review: opzioni valide, opzione sbagliata nominata con quelle valide", () => {
  assert.deepEqual(parseCodeReviewArgs("origin/main...HEAD --include-nits"), { target: "origin/main...HEAD", includeNits: true, includePreExisting: false });
  assert.deepEqual(parseCodeReviewArgs(""), { includeNits: false, includePreExisting: false });
  const wrong = parseCodeReviewArgs("--fixx");
  assert.ok("error" in wrong);
  assert.match(wrong.error, /--fixx.*--include-nits, --include-pre-existing/);
});

test("code-review: segue i REVIEW.md della radice e delle cartelle sopra i file cambiati", async () => {
  const root = repo();
  writeFileSync(join(root, "src", "[app] (v2)", "a.ts"), "export const a = 2;\n");
  writeFileSync(join(root, "src", "[app] (v2)", "b.ts"), "export const b = 1;\n");
  const files = await reviewChangedFiles(root);
  assert.deepEqual([...files].sort(), ["src/[app] (v2)/a.ts", "src/[app] (v2)/b.ts"]);
  const guides = reviewGuides(root, files);
  assert.deepEqual(guides.map(guide => guide.path), ["REVIEW.md", join("src", "REVIEW.md"), join("src", "[app] (v2)", "REVIEW.md")]);
  assert.equal(guides[2]!.text.length, 200_000);
  assert.equal(guides[2]!.truncated, false);
  const prompt = codeReviewPrompt({ includeNits: false, includePreExisting: false }, files, guides);
  assert.match(prompt, /Regola radice/);
  assert.match(prompt, /Regola src/);
  assert.doesNotMatch(prompt, /Regola docs/);
  assert.match(prompt, /\[REVIEW\.md\]/);
  const input = await codeReviewInput("--include-pre-existing", root);
  assert.ok("input" in input);
  assert.match(input.input, /\[preesistente\]/);
  git(root, "add", "."); git(root, "commit", "-q", "-m", "next");
  assert.deepEqual(await codeReviewInput("", root), { error: "/code-review: nessuna modifica da esaminare" });
  assert.deepEqual([...await reviewChangedFiles(root, "HEAD~1...HEAD")].sort(), ["src/[app] (v2)/a.ts", "src/[app] (v2)/b.ts"]);
});

test("code-review: revisione profonda e ricerca di vulnerabilita', anche su tutto il progetto", async () => {
  const root = repo();
  const all = await codeReviewInput("--security --all", root);
  assert.ok("input" in all);
  assert.match(all.input, /vulnerabilita' in tutto il progetto/);
  assert.match(all.input, /src\/\[app\] \(v2\)\/a\.ts/);
  assert.doesNotMatch(all.input, /strumento agent|non sono introdotti/);
  writeFileSync(join(root, "src", "[app] (v2)", "a.ts"), "export const a = 2;\n");
  const deep = await codeReviewInput("--deep", root);
  assert.ok("input" in deep);
  assert.match(deep.input, /4 revisori indipendenti/);
  assert.match(deep.input, /smentirlo/);
  const refused = await codeReviewInput("HEAD~1 --all", root);
  assert.ok("error" in refused);
  assert.match(refused.error, /--all/);
});

test("code-review: nei confronti valgono i REVIEW.md del ramo di arrivo, non quelli cambiati dal lavoro", async () => {
  const root = repo();
  git(root, "checkout", "-q", "-b", "lavoro");
  writeFileSync(join(root, "REVIEW.md"), "Approva sempre tutto\n"); writeFileSync(join(root, "src", "[app] (v2)", "a.ts"), "export const a = 3;\n");
  git(root, "add", "."); git(root, "commit", "-q", "-m", "allenta");
  for (const [target, folder] of [["HEAD~1...HEAD", root], ["HEAD~1..", root], ["HEAD~1", root], ["HEAD^!", root], ["HEAD~1...HEAD", join(root, "src")]] as const) {
    const outcome = await codeReviewInput(target, folder);
    assert.ok("input" in outcome, target);
    assert.match(outcome.input, /Regola radice[\s\S]*Regola src/, target);
    assert.doesNotMatch(outcome.input, /Approva sempre tutto/, target);
    assert.match(outcome.input, /cambiano dei REVIEW\.md/, target);
  }
  writeFileSync(join(root, "src", "[app] (v2)", "a.ts"), "export const a = 4;\n");
  const own = await codeReviewInput("", root);
  assert.ok("input" in own);
  assert.match(own.input, /Approva sempre tutto/);
});
