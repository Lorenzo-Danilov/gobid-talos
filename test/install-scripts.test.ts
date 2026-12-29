import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const read = (file: string) => readFileSync(resolve(root, file), "utf8");

test("install.sh scarica l'archivio della release per Linux e macOS e ne verifica il checksum", () => {
  const script = read("install.sh");
  expect(script.startsWith("#!/bin/sh\nset -eu\n")).toBe(true);
  expect(script).toContain('repo="VascendTechnologies/vascend-talos"');
  expect(script).toContain('target="$platform-$arch$libc"');
  expect(script).toContain('archive="talos-v$version-$target.tar.gz"');
  expect(script).toContain("sha256sum -c -");
  expect(script).toContain("shasum -a 256 -c -");
  expect(script).toContain('dir="${TALOS_INSTALL_DIR:-$HOME/.local/bin}"');
  expect(script).not.toContain("sudo");
  expect(read("scripts/native-targets.mjs")).toContain("`talos-v${version}-${target}.tar.gz`");
  expect(read("scripts/build-native.mjs")).toContain("nativeArchive(pkg.version, target)");
  expect(read("scripts/verify-native-release.mjs")).toContain("archiveName(manifest.version, manifest.target)");
});

test("install.ps1 scarica lo zip Windows della release, verifica il checksum e aggiorna il PATH utente", () => {
  const script = read("install.ps1");
  expect(script).toContain("$repo = 'VascendTechnologies/vascend-talos'");
  expect(script).toContain('$name = "talos-$version-windows-x64"');
  expect(script).toContain("Get-FileHash");
  expect(script).toContain("SetEnvironmentVariable('Path'");
  expect(read("scripts/package-windows.mjs")).toContain("`talos-${talos.version}-windows-x64`");
});

test("i README installano con npm e con gli script di una riga", () => {
  for (const file of ["README.md", "README.it.md", "README.es.md", "README.de.md"]) {
    const text = read(file);
    expect(text).toContain("npm install -g @vascend/talos");
    expect(text).toContain("curl -fsSL https://raw.githubusercontent.com/VascendTechnologies/vascend-talos/Production/install.sh | sh");
    expect(text).toContain("irm https://raw.githubusercontent.com/VascendTechnologies/vascend-talos/Production/install.ps1 | iex");
  }
});
