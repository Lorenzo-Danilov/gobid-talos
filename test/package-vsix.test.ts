import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";

const root = join(import.meta.dir, "..");
const { crc32, createZip, buildVsix, contentTypesXml, vsixManifestXml, vsixFileName, parseVsixArgs } = await import(join(root, "scripts", "package-vsix.mjs"));

function readZip(buffer: Buffer): Map<string, Buffer> {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buffer.readUInt16LE(end + 10);
  let cursor = buffer.readUInt32LE(end + 16);
  const files = new Map<string, Buffer>();
  for (let i = 0; i < count; i += 1) {
    expect(buffer.readUInt32LE(cursor)).toBe(0x02014b50);
    const method = buffer.readUInt16LE(cursor + 10);
    const crc = buffer.readUInt32LE(cursor + 16);
    const size = buffer.readUInt32LE(cursor + 20);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const local = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    const localNameLength = buffer.readUInt16LE(local + 26);
    const body = buffer.subarray(local + 30 + localNameLength, local + 30 + localNameLength + size);
    const data = method === 8 ? inflateRawSync(body) : Buffer.from(body);
    expect(crc32(data)).toBe(crc);
    files.set(name, data);
    cursor += 46 + nameLength;
  }
  return files;
}

describe("package-vsix", () => {
  test("crc32 coincide con il valore di riferimento", () => {
    expect(crc32(Buffer.from("123456789"))).toBe(0xcbf43926);
  });

  test("lo zip si rilegge con contenuti e crc corretti", () => {
    const zip = createZip([{ name: "a.txt", data: "ciao ".repeat(50) }, { name: "dir/b.bin", data: Buffer.from([1, 2, 3]) }]);
    const files = readZip(zip);
    expect(files.get("a.txt")?.toString()).toBe("ciao ".repeat(50));
    expect([...files.get("dir/b.bin")!]).toEqual([1, 2, 3]);
  });

  test("il pacchetto contiene manifest, content types e file dell'estensione", () => {
    const { pkg, buffer, names } = buildVsix(join(root, "editors", "vscode"), join(root, "LICENSE"));
    const files = readZip(buffer);
    expect(names[0]).toBe("extension.vsixmanifest");
    for (const required of ["[Content_Types].xml", "extension/package.json", "extension/extension.js", "extension/README.md", "extension/LICENSE.txt", "extension/src/rpc-client.js", "extension/media/chat.js", "extension/package.nls.it.json"]) {
      expect(files.has(required)).toBe(true);
    }
    const manifest = files.get("extension.vsixmanifest")!.toString();
    expect(manifest).toContain(`Id="${pkg.name}" Version="${pkg.version}" Publisher="${pkg.publisher}"`);
    expect(manifest).not.toContain("%description%");
    expect(manifest).toContain('Value="workspace"');
    expect(files.get("[Content_Types].xml")!.toString()).toContain('Extension=".js"');
  });

  test("il pacchetto dichiara e contiene l'icona PNG dell'estensione", () => {
    const { pkg, buffer } = buildVsix(join(root, "editors", "vscode"), join(root, "LICENSE"));
    const files = readZip(buffer);
    expect(pkg.icon).toBe("media/gobid-icon.png");
    const icon = files.get(`extension/${pkg.icon}`)!;
    expect(icon.subarray(1, 4).toString()).toBe("PNG");
    expect([icon.readUInt32BE(16), icon.readUInt32BE(20)]).toEqual([256, 256]);
    const manifest = files.get("extension.vsixmanifest")!.toString();
    expect(manifest).toContain("<Icon>extension/media/gobid-icon.png</Icon>");
    expect(manifest).toContain('Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/media/gobid-icon.png"');
    expect(vsixManifestXml({ ...pkg, icon: undefined }, {})).not.toContain("<Icon>");
  });

  test("il pacchetto per piattaforma include il binario e dichiara il TargetPlatform", () => {
    const scratch = mkdtempSync(join(tmpdir(), "vsix-"));
    const binary = join(scratch, "talos.exe");
    writeFileSync(binary, Buffer.from("MZ-finto"));
    const { pkg, target, buffer } = buildVsix(join(root, "editors", "vscode"), join(root, "LICENSE"), { target: "win32-x64", binary });
    const files = readZip(buffer);
    expect(target).toBe("win32-x64");
    expect(files.get("extension/bin/talos.exe")!.toString()).toBe("MZ-finto");
    expect(files.get("extension.vsixmanifest")!.toString()).toContain('TargetPlatform="win32-x64"');
    expect(files.get("[Content_Types].xml")!.toString()).toContain('Extension=".exe"');
    expect(vsixFileName(pkg, target)).toBe(`gobidgroup.talos-${pkg.version}@win32-x64.vsix`);
    expect(() => buildVsix(join(root, "editors", "vscode"), join(root, "LICENSE"), { binary })).toThrow();
    expect(() => buildVsix(join(root, "editors", "vscode"), join(root, "LICENSE"), { target: "amiga" })).toThrow();
    expect(parseVsixArgs(["--target", "win32-x64", "--binary", "x"])).toEqual({ target: "win32-x64", binary: "x" });
    expect(() => parseVsixArgs(["--strano"])).toThrow();
  });

  test("lo zip Windows contiene build nativa, vsix con binario e istruzioni", async () => {
    const { buildWindowsBundle } = await import(join(root, "scripts", "package-windows.mjs"));
    const nativeDir = mkdtempSync(join(tmpdir(), "native-"));
    for (const name of ["talos.exe", "LICENSE", "THIRD_PARTY_NOTICES.md", "BUILD.json"]) writeFileSync(join(nativeDir, name), `contenuto ${name}`);
    const bundle = buildWindowsBundle(root, nativeDir);
    const files = readZip(bundle.buffer);
    const folder = bundle.name.replace(/\.zip$/, "");
    expect(folder).toMatch(/^talos-\d+\.\d+\.\d+-windows-x64$/);
    expect(files.get(`${folder}/talos.exe`)!.toString()).toBe("contenuto talos.exe");
    expect(files.get(`${folder}/LEGGIMI.txt`)!.toString()).toContain(bundle.vsixName);
    const inner = readZip(files.get(`${folder}/${bundle.vsixName}`)!);
    expect(inner.get("extension/bin/talos.exe")!.toString()).toBe("contenuto talos.exe");
    expect(() => buildWindowsBundle(root, join(nativeDir, "manca"))).toThrow(/Build nativa mancante/);
  });

  test("i metadati escapano l'XML", () => {
    const xml = vsixManifestXml({ name: "n", version: "1", publisher: "p", displayName: "a<b", description: "%d%", engines: { vscode: "^1" } }, { d: "x & y" });
    expect(xml).toContain("<DisplayName>a&lt;b</DisplayName>");
    expect(xml).toContain("x &amp; y");
    expect(contentTypesXml(["a.weird"])).toContain('ContentType="application/octet-stream"');
  });
});
