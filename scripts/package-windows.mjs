import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildVsix, createZip, vsixFileName } from "./package-vsix.mjs";

const NATIVE_FILES = ["talos.exe", "LICENSE", "THIRD_PARTY_NOTICES.md", "BUILD.json"];

export function installNotes(vsixName, version) {
  return [
    `Talos ${version} per Windows x64 - GobidGroup Talos`,
    "",
    "IT",
    "1. Estrai questa cartella dove preferisci, ad esempio C:\\Tools\\talos.",
    `2. Nell'editor: Estensioni > ... > Installa da VSIX e scegli ${vsixName}.`,
    "   Oppure da terminale: code --install-extension " + vsixName,
    "3. L'estensione usa il talos.exe incluso: non serve configurare nulla.",
    "4. Per usare Talos anche da terminale aggiungi questa cartella al PATH ed esegui: talos",
    "",
    "EN",
    "1. Extract this folder wherever you like, for example C:\\Tools\\talos.",
    `2. In the editor: Extensions > ... > Install from VSIX and pick ${vsixName}.`,
    "   Or from a terminal: code --install-extension " + vsixName,
    "3. The extension uses the bundled talos.exe: nothing to configure.",
    "4. To use Talos from a terminal too, add this folder to PATH and run: talos",
    "",
  ].join("\r\n");
}

export function buildWindowsBundle(root, nativeDir) {
  for (const name of NATIVE_FILES) {
    if (!existsSync(join(nativeDir, name))) throw new Error(`Build nativa mancante: ${join(nativeDir, name)}. Esegui prima: node scripts/build-native.mjs --target windows-x64`);
  }
  const talos = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const vsix = buildVsix(join(root, "editors", "vscode"), join(root, "LICENSE"), { target: "win32-x64", binary: join(nativeDir, "talos.exe") });
  const vsixName = vsixFileName(vsix.pkg, vsix.target);
  const folder = `talos-${talos.version}-windows-x64`;
  const entries = [
    ...NATIVE_FILES.map((name) => ({ name: `${folder}/${name}`, data: readFileSync(join(nativeDir, name)) })),
    { name: `${folder}/${vsixName}`, data: vsix.buffer },
    { name: `${folder}/LEGGIMI.txt`, data: installNotes(vsixName, talos.version) },
  ];
  return { name: `${folder}.zip`, buffer: createZip(entries), entries: entries.map((entry) => entry.name), vsixName, vsixBuffer: vsix.buffer };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const talos = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const nativeDir = process.argv[2] ?? join(root, "output", "native", `v${talos.version}`, "windows-x64");
  const bundle = buildWindowsBundle(root, nativeDir);
  const outDir = join(root, "dist", "windows");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, bundle.vsixName), bundle.vsixBuffer);
  writeFileSync(join(outDir, bundle.name), bundle.buffer);
  console.log(`${join(outDir, bundle.name)} (${bundle.entries.length} file, ${bundle.buffer.length} byte)`);
}
