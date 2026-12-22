import test from "node:test";
import assert from "node:assert/strict";
import { isReadOnlyCommand, isReadOnlyShellCall } from "../src/tools/read-only-command.js";

const READS = [
  "rg pippo src", "rg -n 'a|b' src | head -20", "rg --files -g '*.ts' | wc -l", 'grep -rn "foo$" .', "ls -la src && cat package.json",
  "git status --short", "git --no-pager log --oneline -5", "git -C sub diff HEAD~1 -- src", "git show HEAD:src/a.ts", "git branch -a", "git remote -v",
  "sed -n '10,20p' src/a.ts", "sed -n '1,5p;9p' a", "find . -name '*.ts' -type f 2>/dev/null", "cat a 2>&1 | tail -5", "ls missing 2> /dev/null; pwd",
  "sort a | uniq -c | sort -rn", "jq '.scripts' package.json", "rg 'x > y' src", "echo \"a; rm -rf b\"", "head -5 a\ntail -n 3 b", "git diff --output-indicator-new=+",
];

const WRITES = [
  "", "   ", "npm test", "rm -rf x", "./rg x", "/usr/bin/rg x", "cat a > b", "cat a >> b", "cat a >/dev/nullx", "cat a 2>err", "cat a &> /dev/null", "cat <in",
  "rg x | tee out", "rg x | xargs rm", "rg x & rm y", "rg x |& cat", "rg x && rm y", "rg x; npm i", "rg x\nrm y",
  "echo $(rm x)", "echo `rm x`", 'echo "$(rm x)"', 'echo "`rm x`"', "cat <(rm x)", "cat $FILE", 'cat "$FILE"', "echo $'\\n'", 'echo "${x}"',
  "FOO=1 rg x", "env rg x", "command rg x", "cd src", "cd src && rg x", "(rg x)", "{ rg x; }", "if true; then rm x; fi", "! rg x",
  "rg --pre ./evil x", "rg --pre=./evil x", "rg --pr ./evil x", "rg --hostname-bin=./evil x",
  "find . -delete", "find . -exec rm {} +", "find . -execdir rm x ';'", "find . -ok rm x ';'", "find . -fprint out", "find . -fls out", "find . -{delete,print}",
  "sort -o a a", "sort -uo a a", "sort --output=a a", "sort --outp a a", "sort --compress-program=./evil a", "uniq a b", "tail -f log", "tail --follow log", "tree -o out",
  "sed -i s/a/b/ f", "sed -n 'w out' f", "sed -n '1p;w out' f", "sed -n '1e rm x' f", "sed 's/a/b/' f", "sed -ni 1p f", "sed -n --in-place 1p f", "sed -n -f script 1p",
  "git commit -m x", "git checkout .", "git -c core.pager=./evil log", "git --exec-path=. log", "git diff --output=x", "git diff --outp=x", "git diff --ext-diff", "git log --textconv",
  "git grep -O./evil x", "git grep --open-files-in-pager=./evil x", "git branch nuova", "git branch -D x", "git remote add a b", "git stash", "git tag v1", "git config a b", "git",
  "awk 'BEGIN{system(\"rm x\")}'", "python -c 1", "file -C -m x", "rg 'aperto", "rg x \\", "r\\\ng x", "constructor", "toString x",
];

test("comandi di sola lettura: riconosciuti", () => {
  assert.deepEqual(READS.filter((command) => !isReadOnlyCommand(command)), []);
});

test("comandi che scrivono, eseguono altro o sono dubbi: mai promossi", () => {
  assert.deepEqual(WRITES.filter(isReadOnlyCommand), []);
});

test("chiamata shell: sfondo, fuori sandbox, segreti e altre shell restano seriali", () => {
  const command = "rg x";
  assert.equal(isReadOnlyShellCall({ command, shell: "bash" }), true);
  for (const extra of [{ background: true }, { unsandboxed: true }, { vault_env: {} }, { shell: "powershell" }, { shell: "cmd" }, { command: 3 }])
    assert.equal(isReadOnlyShellCall({ command, shell: "bash", ...extra }), false, JSON.stringify(extra));
});
