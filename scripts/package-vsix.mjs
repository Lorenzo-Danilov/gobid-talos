import { readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative, extname, sep } from "node:path";
import { deflateRawSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const DOS_TIME = 0;
const DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1;

export function createZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, "utf8");
    const deflated = deflateRawSync(data, { level: 9 });
    const stored = deflated.length >= data.length;
    const body = stored ? data : deflated;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(stored ? 0 : 8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const CONTENT_TYPES = {
  ".json": "application/json",
  ".js": "application/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".md": "text/markdown",
  ".txt": "text/plain",
  ".vsixmanifest": "text/xml",
  ".exe": "application/octet-stream",
};

export const VSIX_TARGETS = ["win32-x64", "win32-arm64", "linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"];

function xml(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function localized(value, nls) {
  const match = /^%(.+)%$/.exec(String(value ?? ""));
  return match && nls[match[1]] !== undefined ? nls[match[1]] : String(value ?? "");
}

export function contentTypesXml(names) {
  const extensions = [...new Set(names.map((name) => extname(name)).filter(Boolean))].sort();
  const defaults = extensions.map((ext) => `<Default Extension="${xml(ext)}" ContentType="${xml(CONTENT_TYPES[ext] ?? "application/octet-stream")}"/>`);
  return `<?xml version="1.0" encoding="utf-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${defaults.join("")}</Types>\n`;
}

export function vsixManifestXml(pkg, nls, target) {
  const kind = Array.isArray(pkg.extensionKind) ? pkg.extensionKind.join(",") : "workspace";
  const platform = target ? ` TargetPlatform="${xml(target)}"` : "";
  return `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="${xml(pkg.name)}" Version="${xml(pkg.version)}" Publisher="${xml(pkg.publisher)}"${platform}/>
    <DisplayName>${xml(localized(pkg.displayName, nls))}</DisplayName>
    <Description xml:space="preserve">${xml(localized(pkg.description, nls))}</Description>
    <Tags>${xml((pkg.keywords ?? []).join(","))}</Tags>
    <Categories>${xml((pkg.categories ?? []).join(","))}</Categories>
    <GalleryFlags>Public</GalleryFlags>${pkg.icon ? `\n    <Icon>extension/${xml(pkg.icon)}</Icon>` : ""}
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="${xml(pkg.engines.vscode)}"/>
      <Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value=""/>
      <Property Id="Microsoft.VisualStudio.Code.ExtensionPack" Value=""/>
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="${xml(kind)}"/>
      <Property Id="Microsoft.VisualStudio.Code.LocalizedLanguages" Value=""/>
      <Property Id="Microsoft.VisualStudio.Services.Links.Learn" Value="${xml(pkg.homepage ?? "")}"/>
    </Properties>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code"/>
  </Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE.txt" Addressable="true"/>${pkg.icon ? `\n    <Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/${xml(pkg.icon)}" Addressable="true"/>` : ""}
  </Assets>
</PackageManifest>
`;
}

function listFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

export function collectExtensionFiles(extensionDir, licensePath) {
  const included = ["package.json", "README.md", "extension.js"];
  const files = included.map((name) => ({ name, path: join(extensionDir, name) }));
  for (const name of readdirSync(extensionDir).sort()) {
    if (/^package\.nls(\.[a-z-]+)?\.json$/.test(name)) files.push({ name, path: join(extensionDir, name) });
  }
  for (const folder of ["src", "media"]) {
    for (const full of listFiles(join(extensionDir, folder))) {
      files.push({ name: relative(extensionDir, full).split(sep).join("/"), path: full });
    }
  }
  files.push({ name: "LICENSE.txt", path: licensePath });
  return files;
}

export function buildVsix(extensionDir, licensePath, options = {}) {
  const pkg = JSON.parse(readFileSync(join(extensionDir, "package.json"), "utf8"));
  const nls = JSON.parse(readFileSync(join(extensionDir, "package.nls.json"), "utf8"));
  const target = options.target ?? null;
  if (target && !VSIX_TARGETS.includes(target)) throw new Error(`Target non supportato: ${target}`);
  if (options.binary && !target) throw new Error("--binary richiede --target");
  const files = collectExtensionFiles(extensionDir, licensePath);
  if (options.binary) files.push({ name: `bin/${target.startsWith("win32-") ? "talos.exe" : "talos"}`, path: options.binary });
  const names = files.map((file) => `extension/${file.name}`);
  const entries = [
    { name: "extension.vsixmanifest", data: vsixManifestXml(pkg, nls, target) },
    { name: "[Content_Types].xml", data: contentTypesXml([...names, "extension.vsixmanifest"]) },
    ...files.map((file) => ({ name: `extension/${file.name}`, data: readFileSync(file.path) })),
  ];
  return { pkg, target, buffer: createZip(entries), names: entries.map((entry) => entry.name) };
}

export function vsixFileName(pkg, target) {
  return `${pkg.publisher}.${pkg.name}-${pkg.version}${target ? `@${target}` : ""}.vsix`;
}

export function parseVsixArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if ((flag === "--target" || flag === "--binary") && value) {
      options[flag.slice(2)] = value;
      index += 1;
    } else {
      throw new Error("Uso: node scripts/package-vsix.mjs [--target win32-x64 --binary percorso/talos.exe]");
    }
  }
  return options;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const options = parseVsixArgs(process.argv.slice(2));
  const { pkg, target, buffer, names } = buildVsix(join(root, "editors", "vscode"), join(root, "LICENSE"), options);
  const outDir = join(root, "dist", "vsix");
  mkdirSync(outDir, { recursive: true });
  const outFile = join(outDir, vsixFileName(pkg, target));
  writeFileSync(outFile, buffer);
  console.log(`${outFile} (${names.length} file, ${buffer.length} byte)`);
}
