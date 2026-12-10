import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const read = (file: string) => readFileSync(resolve(root, file), "utf8");

test("install.sh scarica l'archivio Linux della release e ne verifica il checksum", () => {
  const script = read("install.sh");
  expect(script.startsWith("#!/bin/sh\nset -eu\n")).toBe(true);
  expect(script).toContain('repo="Lorenzo-Danilov/gobid-talos"');
  expect(script).toContain('archive="talos-v$version-linux-$arch.tar.gz"');
  expect(script).toContain("sha256sum -c");
  expect(script).toContain('dir="${TALOS_INSTALL_DIR:-$HOME/.local/bin}"');
  expect(script).not.toContain("sudo");
  expect(read("scripts/build-native.mjs")).toContain("`talos-v${pkg.version}-${target}.tar.gz`");
});

test("install.ps1 scarica lo zip Windows della release, verifica il checksum e aggiorna il PATH utente", () => {
  const script = read("install.ps1");
  expect(script).toContain("$repo = 'Lorenzo-Danilov/gobid-talos'");
  expect(script).toContain('$name = "talos-$version-windows-x64"');
  expect(script).toContain("Get-FileHash");
  expect(script).toContain("SetEnvironmentVariable('Path'");
  expect(read("scripts/package-windows.mjs")).toContain("`talos-${talos.version}-windows-x64`");
});

test("i README installano con npm e con gli script di una riga", () => {
  for (const file of ["README.md", "README.it.md", "README.es.md", "README.de.md"]) {
    const text = read(file);
    expect(text).toContain("npm install -g gobidgroup-talos");
    expect(text).toContain("curl -fsSL https://raw.githubusercontent.com/Lorenzo-Danilov/gobid-talos/Production/install.sh | sh");
    expect(text).toContain("irm https://raw.githubusercontent.com/Lorenzo-Danilov/gobid-talos/Production/install.ps1 | iex");
  }
});
