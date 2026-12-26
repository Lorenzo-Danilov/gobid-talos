import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isInside, realOrResolved, startsInside } from "../src/core/path-inside.js";
import { replaceTextFile } from "../src/core/replace-file.js";
import { errorText, listOrEmpty, nonNegativeNumber, switchedOn } from "../src/core/values.js";
import { compareVersions } from "../src/core/version-compare.js";
import { isPdfPath } from "../src/tools/pdf-path.js";
import { parseListOptions } from "../src/tui/cli-list-options.js";

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "talos-helpers-")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

test("la sostituzione di un file lascia solo il testo nuovo e i permessi chiesti", () => {
  const path = join(root, "stato.json");
  writeFileSync(path, "vecchio");
  replaceTextFile(path, "nuovo", 0o600);
  expect(readFileSync(path, "utf8")).toBe("nuovo");
  if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(readdirSync(root)).toEqual(["stato.json"]);
});

test("una sostituzione fallita non lascia file temporanei e riporta l'errore", () => {
  const path = join(root, "occupato");
  mkdirSync(join(path, "dentro"), { recursive: true });
  expect(() => replaceTextFile(path, "nuovo")).toThrow();
  expect(readdirSync(root)).toEqual(["occupato"]);
});

test("una cartella con lo stesso inizio non conta come contenuta", () => {
  expect([startsInside("/a/b", "/a/b"), startsInside("/a/b", "/a/b/c"), startsInside("/a/b", "/a/bc"), startsInside("/", "/a")]).toEqual([true, true, false, true]);
  expect([isInside("/a/b", "/a/b/..c"), isInside("/a/b", "/a")]).toEqual([true, false]);
});

test("il percorso reale segue i collegamenti e altrimenti resta quello risolto", () => {
  const target = join(root, "vero"), link = join(root, "link");
  mkdirSync(target);
  symlinkSync(target, link);
  expect(realOrResolved(link)).toBe(realOrResolved(target));
  expect(realOrResolved(join(root, "assente"))).toBe(resolve(root, "assente"));
});

test("i valori comuni si leggono allo stesso modo ovunque", () => {
  expect([" ON ", "1", "yes", "0", "", undefined].map(switchedOn)).toEqual([true, true, true, false, false, false]);
  expect([0, 3, -1, NaN, "3"].map(nonNegativeNumber)).toEqual([0, 3, undefined, undefined, undefined]);
  expect([errorText(new Error("guasto")), errorText("testo")]).toEqual(["guasto", "testo"]);
  expect(listOrEmpty(() => { throw new Error("guasto"); })).toEqual([]);
  expect([isPdfPath("a.PDF"), isPdfPath("a.txt")]).toEqual([true, false]);
  expect([compareVersions("0.1.30", "0.1.9"), compareVersions("v1.0.0", "1.0.0"), compareVersions("1.0.0", "2.0.0")]).toEqual([1, 0, -1]);
});

test("le opzioni degli elenchi accettano solo il proprio numero", () => {
  expect(parseListOptions(["--json", "--days", "7", "-C", "src"], "--days")).toEqual({ json: true, amount: 7, folder: "src" });
  expect(() => parseListOptions(["--limit", "7"], "--days")).toThrow();
  expect(() => parseListOptions(["--days", "0"], "--days")).toThrow();
});
