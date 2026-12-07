import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  parseTemplateFile,
  splitArgs,
  expandTemplate,
  loadTemplates,
  findTemplate,
  renderTemplate,
} from "../src/prompts/templates.js";

test("splitArgs: rispetta le virgolette", () => {
  assert.deepEqual(splitArgs('Button "click handler" x'), ["Button", "click handler", "x"]);
  assert.deepEqual(splitArgs(""), []);
});

test("expandTemplate: posizionali e $@/$ARGUMENTS", () => {
  assert.equal(expandTemplate("componente $1 con $@", ["Button", "a", "b"]), "componente Button con Button a b");
  assert.equal(expandTemplate("tutto: $ARGUMENTS", ["x", "y"]), "tutto: x y");
});

test("expandTemplate: default ${1:-N}", () => {
  assert.equal(expandTemplate("riassumi in ${1:-7} punti", []), "riassumi in 7 punti");
  assert.equal(expandTemplate("riassumi in ${1:-7} punti", ["3"]), "riassumi in 3 punti");
});

test("expandTemplate: slice ${@:N} e ${@:N:L}", () => {
  assert.equal(expandTemplate("resto: ${@:2}", ["a", "b", "c", "d"]), "resto: b c d");
  assert.equal(expandTemplate("due: ${@:2:2}", ["a", "b", "c", "d"]), "due: b c");
});

test("parseTemplateFile: frontmatter description + argument-hint", () => {
  const dir = mkdtempSync(join(tmpdir(), "tpl-"));
  const path = join(dir, "review.md");
  writeFileSync(path, `---\ndescription: Revisiona le modifiche\nargument-hint: "<file>"\n---\nRevisiona $1.\n`);
  const tpl = parseTemplateFile(path);
  assert.equal(tpl?.name, "review");
  assert.equal(tpl?.description, "Revisiona le modifiche");
  assert.equal(tpl?.argumentHint, "<file>");
  assert.equal(tpl?.body.trim(), "Revisiona $1.");
});

test("parseTemplateFile: senza frontmatter usa prima riga come description", () => {
  const dir = mkdtempSync(join(tmpdir(), "tpl-"));
  const path = join(dir, "fix.md");
  writeFileSync(path, "Correggi il bug descritto: $@\n");
  const tpl = parseTemplateFile(path);
  assert.equal(tpl?.name, "fix");
  assert.equal(tpl?.description, "Correggi il bug descritto: $@");
});

test("loadTemplates: discovery non ricorsiva dalla dir progetto + findTemplate", () => {
  const cwd = mkdtempSync(join(tmpdir(), "proj-"));
  mkdirSync(join(cwd, ".talos", "prompts"), { recursive: true });
  writeFileSync(join(cwd, ".talos", "prompts", "comp.md"), "Crea componente $1 con feature: $@\n");
  const tpls = loadTemplates(cwd);
  const comp = findTemplate(tpls, "comp");
  assert.ok(comp);
  assert.equal(renderTemplate(comp!, 'Button "click handler"'), "Crea componente Button con feature: Button click handler");
});

test("loadTemplates: extraPaths sovrascrive per nome", () => {
  const dir = mkdtempSync(join(tmpdir(), "extra-"));
  const path = join(dir, "custom.md");
  writeFileSync(path, "Template custom: $1\n");
  const tpls = loadTemplates(mkdtempSync(join(tmpdir(), "empty-")), [path]);
  assert.ok(findTemplate(tpls, "custom"));
});
