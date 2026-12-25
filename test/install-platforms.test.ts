import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { NATIVE_TARGETS, archiveName, nativeTarget } from "../scripts/native-targets.mjs";

const installer = fileURLToPath(new URL("../install.sh", import.meta.url));
interface System { readonly os: string; readonly machine: string; readonly musl?: boolean; readonly translated?: boolean; readonly missing?: boolean; readonly corrupt?: boolean; readonly broken?: boolean }

function install(t: { after(fn: () => void): void }, system: System) {
  const root = mkdtempSync(join(tmpdir(), "talos-install-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin"), release = join(root, "release"), home = join(root, "home"), log = join(root, "requests");
  for (const folder of [bin, release, home]) mkdirSync(folder);
  const command = (name: string, body: string) => { writeFileSync(join(bin, name), "#!/bin/sh\n" + body + "\n"); chmodSync(join(bin, name), 0o755); };
  writeFileSync(join(release, "talos"), "#!/bin/sh\n" + (system.broken ? "exit 127" : "echo Talos 9.9.9") + "\n"); chmodSync(join(release, "talos"), 0o755);
  spawnSync("tar", ["-czf", join(root, "archive.tar.gz"), "-C", release, "talos"]);
  const digest = createHash("sha256").update(readFileSync(join(root, "archive.tar.gz"))).digest("hex");
  command("uname", `case "$1" in -s) echo ${system.os} ;; *) echo ${system.machine} ;; esac`);
  command("ldd", system.musl ? 'echo "musl libc (x86_64)" >&2; exit 1' : 'echo "ldd (GNU libc) 2.39"');
  command("sysctl", `echo ${system.translated ? 1 : 0}`);
  command("curl", `url=""; out=""
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift ;; http*) url="$1" ;; esac; shift; done
echo "$url" >> "${log}"
case "$url" in
  */SHA256SUMS) name="$(sed -n 's#.*/\\(talos-v.*tar.gz\\)#\\1#p' "${log}" | head -1)"; echo "${system.corrupt ? "0".repeat(64) : digest}  $name" > "$out" ;;
  *) ${system.missing ? "exit 22" : `cp "${join(root, "archive.tar.gz")}" "$out"`} ;;
esac`);
  const result = spawnSync("sh", [installer], { encoding: "utf8", env: { PATH: bin + ":/usr/bin:/bin", HOME: home, TALOS_VERSION: "9.9.9", SHELL: system.os === "Darwin" ? "/bin/zsh" : "/bin/bash", TMPDIR: root } });
  return { status: result.status, text: result.stdout + result.stderr, asked: existsSync(log) ? readFileSync(log, "utf8") : "", installed: existsSync(join(home, ".local/bin/talos")) };
}

const unix = process.platform !== "win32";
for (const [title, system, target] of [
  ["Linux", { os: "Linux", machine: "x86_64" }, "linux-x64"],
  ["Alpine", { os: "Linux", machine: "aarch64", musl: true }, "linux-arm64-musl"],
  ["Mac with Apple processor", { os: "Darwin", machine: "arm64" }, "darwin-arm64"],
  ["Mac with Intel processor", { os: "Darwin", machine: "x86_64" }, "darwin-x64"],
  ["Apple processor seen as Intel", { os: "Darwin", machine: "x86_64", translated: true }, "darwin-arm64"],
] as const) test(`install.sh picks the right archive on ${title}`, { skip: !unix || target === "linux-x64" && existsSync("/etc/alpine-release") }, t => {
  const result = install(t, system);
  assert.equal(result.status, 0, result.text); assert.equal(result.installed, true);
  assert.ok(NATIVE_TARGETS.includes(target));
  assert.match(result.asked, new RegExp("/v9\\.9\\.9/" + archiveName("9.9.9", target).replaceAll(".", "\\.") + "\n"));
  assert.match(result.text, system.os === "Darwin" ? /\.zshrc/ : target.endsWith("musl") ? /\.profile/ : /\.bashrc/);
});

test("install.sh installs nothing when the download is missing, altered or does not start", { skip: !unix }, t => {
  const missing = install(t, { os: "Darwin", machine: "arm64", missing: true });
  assert.equal(missing.status, 1); assert.equal(missing.installed, false); assert.match(missing.text, /npm install -g gobidgroup-talos/);
  const corrupt = install(t, { os: "Linux", machine: "x86_64", corrupt: true });
  assert.equal(corrupt.status, 1); assert.equal(corrupt.installed, false); assert.match(corrupt.text, /checksum/);
  const broken = install(t, { os: "Linux", machine: "x86_64", musl: true, broken: true });
  assert.equal(broken.status, 1); assert.equal(broken.installed, false); assert.match(broken.text, /apk add libstdc\+\+ libgcc/);
  assert.equal(install(t, { os: "FreeBSD", machine: "amd64" }).status, 1);
});

test("native target names match the compiler ones", () => {
  assert.equal(nativeTarget("linux", "x64", true), "linux-x64-musl");
  assert.equal(nativeTarget("darwin", "arm64", true), "darwin-arm64");
  assert.equal(nativeTarget("win32", "x64"), "windows-x64");
  assert.equal(new Set(NATIVE_TARGETS).size, NATIVE_TARGETS.length);
});
