import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BottomInput } from "../src/tui/bottom-input.js";
import { ShellSuggestions, shellWordAt } from "../src/tui/shell-suggestions.js";

const skip = process.platform === "win32";

function shell(t: TestContext, history: readonly string[] = [], recent: readonly string[] = []) {
  const root = mkdtempSync(join(tmpdir(), "talos-shell-tab-")), cwd = join(root, "progetto"), bin = join(root, "bin"), home = join(root, "casa");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const folder of [cwd, bin, home, join(cwd, "src"), join(cwd, "due parole"), join(home, "Documenti")]) mkdirSync(folder);
  for (const file of ["src/alfa.ts", "src/alba.ts", ".segreto", "nota.txt", "$(touch colpito)"]) writeFileSync(join(cwd, file), "");
  for (const name of ["talprova", "talprovetta"]) { writeFileSync(join(bin, name), ""); chmodSync(join(bin, name), 0o755); }
  writeFileSync(join(bin, "talnonesegue"), ""); chmodSync(join(bin, "talnonesegue"), 0o644);
  const suggestions = new ShellSuggestions({ cwd: () => cwd, env: { PATH: bin, HOME: home }, recent: () => recent, history: async () => history, changed: () => {} });
  const tab = async (text: string) => {
    let line = text, at = text.length;
    await suggestions.complete(text, text.length, (next, cursor) => { line = next; at = cursor; return true; });
    return { line, names: suggestions.suggestions(line, at).map(row => row.name), rows: suggestions.suggestions(line, at) };
  };
  return { tab, cwd };
}

test("words, quotes and separators are read as a shell reads them", () => {
  const word = (line: string) => { const { value, command, quote, program } = shellWordAt(line, 0); return [value, command, quote, program]; };
  assert.deepEqual(word("git sta"), ["sta", false, "", "git"]); assert.deepEqual(word("a && gi"), ["gi", true, "", ""]); assert.deepEqual(word("A=1 sudo gi"), ["gi", true, "", ""]);
  assert.deepEqual(word("cat due\\ par"), ["due par", false, "", "cat"]); assert.deepEqual(word('cat "due p'), ["due p", false, '"', "cat"]); assert.deepEqual(word("ls > fi"), ["fi", false, "", ""]);
  assert.equal(word("cat $HOME/x")[0], "\0"); assert.deepEqual(word("ls "), ["", false, "", "ls"]);
});

test("Tab completes commands, paths, folders and names with spaces", { skip }, async t => {
  const { tab } = shell(t);
  const programs = await tab("!talp"); assert.equal(programs.line, "!talprov"); assert.deepEqual(programs.names, ["talprova", "talprovetta"]);
  assert.equal((await tab("!talprove")).line, "!talprovetta "); assert.equal((await tab("!talnon")).line, "!talnon");
  const files = await tab("!cat src/al"); assert.deepEqual(files.names, ["alba.ts", "alfa.ts"]); assert.equal((await tab("!!cat src/alf")).line, "!!cat src/alfa.ts ");
  assert.equal((await tab("!cat due")).line, "!cat due\\ parole/"); assert.equal((await tab('!cat "due')).line, '!cat "due parole/');
  assert.deepEqual((await tab("!cd ")).names, ["due parole/", "src/"]); assert.equal((await tab("!cat .se")).line, "!cat .segreto "); assert.equal((await tab("!ls ~/Do")).line, "!ls ~/Documenti/");
  assert.equal((await tab("!cat $(")).line, "!cat $("); assert.equal((await tab("!cat \\$")).line, "!cat \\$\\(touch\\ colpito\\) ");
});

test("Tab offers the shell lines already used, newest first", { skip }, async t => {
  const { tab } = shell(t, ["! git push origin", "!git pull", "parla di git", "! ls"], ["!!git status"]);
  const found = await tab("!git "); assert.deepEqual(found.names.slice(0, 3), ["git status", "git push origin", "git pull"]);
  assert.equal(found.rows[1]!.value, "git push origin"); assert.deepEqual(found.rows[1]!.replace, { start: 1, end: 5 });
  assert.equal((await tab("!git pus")).line, "!git push origin"); assert.deepEqual((await tab("!")).names, ["git status", "git push origin", "git pull", "ls"]);
});

test("in shell mode Tab never sends, and a completion that arrives late does not touch newer text", t => {
  const sent: string[] = [], places: ((text: string, cursor: number) => boolean)[] = [];
  const input = new BottomInput({ promptText: () => ">", footerLines: () => [], completion: () => null, hint: () => "", onSubmit: async line => { sent.push(line); }, onQuit: () => {}, onShellTab: (_buffer, _cursor, place) => { places.push(place); } });
  const probe = input as unknown as { active: boolean; render(): void; feed(text: string): void; buffer: string };
  probe.active = true; probe.render = () => {}; t.after(() => { probe.active = false; });
  probe.feed("!rm -r"); probe.feed("\t"); assert.equal(places.length, 1); assert.deepEqual(sent, []);
  probe.feed("x"); assert.equal(places[0]!("!altro", 6), false); assert.equal(probe.buffer, "!rm -rx");
  probe.feed("\t"); assert.equal(places[1]!("!rm -rx/", 8), true); assert.equal(probe.buffer, "!rm -rx/");
});
