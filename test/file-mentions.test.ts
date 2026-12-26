import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expandFileMentions, parseFileMentions } from "../src/tui/file-mentions.js";

function workspace() {
  const root = mkdtempSync(join(tmpdir(), "talos-mentions-"));
  const cwd = join(root, "repo"), outside = join(root, "fuori");
  mkdirSync(join(cwd, "src"), { recursive: true }); mkdirSync(outside);
  writeFileSync(join(cwd, "src", "a.ts"), Array.from({ length: 20 }, (_, i) => `riga ${i + 1}`).join("\n"));
  writeFileSync(join(outside, "segreto.txt"), "non deve uscire");
  return { cwd, outside };
}

test("parseFileMentions: percorso, intervalli #10-12, #L3-L4 e punteggiatura finale", () => {
  assert.deepEqual(parseFileMentions("vedi @src/a.ts#10-12 e @b.md#L3-L4, poi @c.ts."), [
    { raw: "@src/a.ts#10-12", path: "src/a.ts", start: 10, end: 12 },
    { raw: "@b.md#L3-L4", path: "b.md", start: 3, end: 4 },
    { raw: "@c.ts.", path: "c.ts" },
  ]);
  assert.deepEqual(parseFileMentions("scrivi a mario@example.com"), []);
});

test("expandFileMentions: allega solo le righe chieste, numerate, e lascia il testo dell'utente", () => {
  const { cwd } = workspace();
  const out = expandFileMentions("guarda @src/a.ts#10-12", cwd);
  assert.ok(out.startsWith("guarda @src/a.ts#10-12\n\n"));
  assert.match(out, /<file path="src\/a\.ts" lines="10-12">\n10\triga 10\n11\triga 11\n12\triga 12\n<\/file>/);
  assert.doesNotMatch(out, /riga 9\b|riga 13/);
  assert.match(expandFileMentions("@src/a.ts", cwd), /20\triga 20/);
});

test("expandFileMentions: ignora file inesistenti, fuori dal progetto o raggiunti con un link", () => {
  const { cwd, outside } = workspace();
  symlinkSync(join(outside, "segreto.txt"), join(cwd, "link.txt"));
  for (const text of ["@nonce.ts", `@${join(outside, "segreto.txt")}`, "@../fuori/segreto.txt", "@link.txt"]) {
    assert.equal(expandFileMentions(text, cwd), text);
  }
  assert.match(expandFileMentions(`@${join(outside, "segreto.txt")}`, cwd, [outside]), /non deve uscire/);
});

test("a mentioned folder brings the list of its entries and nothing else", () => {
  const { cwd, outside } = workspace();
  mkdirSync(join(cwd, "src", "parti")); mkdirSync(join(cwd, "src", "node_modules")); writeFileSync(join(cwd, "src", ".env"), "CHIAVE=1");
  const out = expandFileMentions("guarda @src/", cwd);
  assert.equal(out, 'guarda @src/\n\n<directory path="src">\nparti/\n.env\na.ts\n</directory>');
  assert.equal(expandFileMentions("guarda @src", cwd), out.replace("@src/", "@src"));
  for (const text of ["@../fuori", `@${outside}`]) assert.equal(expandFileMentions(text, cwd), text);
});

test("a very large folder is cut and says how many entries are missing", () => {
  const { cwd } = workspace();
  mkdirSync(join(cwd, "tanti")); for (let index = 0; index < 205; index++) writeFileSync(join(cwd, "tanti", "f" + index), "");
  const out = expandFileMentions("@tanti", cwd);
  assert.match(out, /note="altri 5 elementi/); assert.equal(out.match(/^f\d+$/gm)?.length, 200);
});
