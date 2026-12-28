import { spawnSync } from "node:child_process";
import { createHash, createPrivateKey, sign } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dashboardBuild, dashboardResource } from "./dashboard-files.mjs";
import { NATIVE_TARGETS as targets, archiveName as nativeArchive, hostUsesMusl, nativeTarget } from "./native-targets.mjs";

const repo = fileURLToPath(new URL("../", import.meta.url));
const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"));
const host = nativeTarget(process.platform, process.arch, hostUsesMusl());
const args = process.argv.slice(2).filter(arg => arg !== "--");
let selected = [host];
if (args[0] === "--all" && args.length === 1) selected = targets;
else if (args[0] === "--target" && args.length === 2) selected = args[1].split(",");
else if (args.length) throw new Error("Usage: node scripts/build-native.mjs [--all | --target linux-x64,windows-x64]");
if (!selected.length || selected.some(target => !targets.includes(target)) || new Set(selected).size !== selected.length) throw new Error("Unsupported or duplicate native target");
if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) throw new Error("Native releases require a stable package version");
if (pkg.license !== "SEE LICENSE IN LICENSE") throw new Error("Native release requires the GobidGroup license package metadata");
const bun = process.env.TALOS_BUILD_BUN || "bun";
function run(command, argv, options = {}) {
  const result = spawnSync(command, argv, { cwd: repo, encoding: "utf8", ...options });
  if (result.error || result.status !== 0) throw new Error(`${command} failed: ${result.error?.message ?? result.stderr ?? result.status}`);
  return result.stdout;
}
const bunVersion = run(bun, ["--version"]).trim();
if (bunVersion !== "1.4.2") throw new Error("Native build is pinned to Bun 1.4.2; update the compiler and bundled notices together");
const release = join(process.env.TALOS_NATIVE_OUTPUT ? resolve(process.env.TALOS_NATIVE_OUTPUT) : join(repo, "output", "native"), `v${pkg.version}`);
mkdirSync(release, { recursive: true });
const stage = mkdtempSync(join(release, ".build-"));
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
try {
  const resources = { "workflow-runner": readFileSync(join(repo, "src/core/workflow-runner.cjs"), "utf8") };
  for (const name of ["mod-state-helpers", "mod-ui-tree"]) {
    const output = join(stage, `${name}.mjs`);
    run(bun, ["build", join(repo, `src/plugins/${name}.ts`), "--target=bun", "--format=esm", "--minify", "--sourcemap=none", `--outfile=${output}`]);
    resources[name] = readFileSync(output, "utf8");
  }
  resources.dashboard = dashboardResource(dashboardBuild({ required: true }));
  const entry = join(stage, "entry.ts");
  writeFileSync(entry, `import {daemonCliRequest, fastCliRequest} from ${JSON.stringify(join(repo, "src/core/cli-entry.ts"))};
    import {paintInstantFrame} from ${JSON.stringify(join(repo, "src/tui/instant-frame.ts"))};
    const request = fastCliRequest(process.argv.slice(2));
    if (request === "version") process.stdout.write(${JSON.stringify(`Talos ${pkg.version}\n`)});
    else if (daemonCliRequest(process.argv.slice(2)) === "thin") { const {runThinClient} = await import(${JSON.stringify(join(repo, "src/thin/client.ts"))}); process.exit(await runThinClient({version:${JSON.stringify(pkg.version)},argv:process.argv.slice(2),env:process.env})); }
    else if (request === "help") { const {cliHelp} = await import(${JSON.stringify(join(repo, "src/core/cli-help.ts"))}); process.stdout.write(cliHelp() + "\\n"); }
    else {
      if (paintInstantFrame()) await new Promise(resolve => setTimeout(resolve, 1));
      const [{installNativeRuntime}, computerUse] = await Promise.all([import(${JSON.stringify(join(repo, "src/distribution/native-runtime.ts"))}), import(${JSON.stringify(join(repo, "src/vendor/computer-use/computer-tools.js"))})]);
      installNativeRuntime({version:${JSON.stringify(pkg.version)},resources:${JSON.stringify(resources)},computerUse});
      await import(${JSON.stringify(join(repo, "src/index.ts"))});
    }\n`);
  for (const target of selected) {
    const directory = join(release, target), executable = target.startsWith("windows-") ? "talos.exe" : "talos";
    mkdirSync(directory, { recursive: true });
    const binary = join(directory, executable);
    run(bun, ["build", entry, "--compile", `--target=bun-${target}`, "--format=esm", "--minify", "--bytecode", "--splitting", "--sourcemap=none",
      "--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig", "--no-compile-autoload-tsconfig", "--no-compile-autoload-package-json", `--outfile=${binary}`]);
    copyFileSync(join(repo, "LICENSE"), join(directory, "LICENSE"));
    copyFileSync(join(repo, "scripts/BUN-LICENSES.md"), join(directory, "THIRD_PARTY_NOTICES.md"));
    const commit = run("git", ["rev-parse", "HEAD"]).trim();
    const dirty = Boolean(run("git", ["status", "--porcelain"]).trim());
    writeFileSync(join(directory, "BUILD.json"), JSON.stringify({ name: "talos", version: pkg.version, target, bunVersion, commit, dirty, sourceMaps: false }, null, 2) + "\n");
    const archiveName = nativeArchive(pkg.version, target), archive = join(release, archiveName);
    run("tar", ["-czf", archive, "-C", directory, executable, "LICENSE", "THIRD_PARTY_NOTICES.md", "BUILD.json"]);
    const [platform, arch, libc] = target.split("-");
    const manifest = Buffer.from(JSON.stringify({ format: 1, name: "talos", version: pkg.version, target, platform, arch, ...(libc ? { libc } : {}), bunVersion,
      archive: { file: archiveName, sha256: digest(readFileSync(archive)), size: readFileSync(archive).length },
      executable: { file: executable, sha256: digest(readFileSync(binary)), size: readFileSync(binary).length } }, null, 2) + "\n");
    const manifestFile = join(release, `talos-v${pkg.version}-${target}.manifest.json`);
    writeFileSync(manifestFile, manifest);
    rmSync(manifestFile + ".sig", { force: true });
    if (process.env.TALOS_NATIVE_SIGNING_KEY) {
      const key = createPrivateKey(process.env.TALOS_NATIVE_SIGNING_KEY);
      if (key.asymmetricKeyType !== "ed25519") throw new Error("Native manifests require an Ed25519 signing key");
      writeFileSync(manifestFile + ".sig", sign(null, manifest, key).toString("base64") + "\n");
    }
    if (target === host) {
      run(process.execPath, [resolve(repo, "scripts/smoke-native.mjs"), binary], { stdio: "inherit" });
      run(process.execPath, [resolve(repo, "scripts/smoke-native-model.mjs"), binary], { stdio: "inherit" });
    }
    console.log(`Built ${archiveName}${target === host ? " (native smoke passed)" : " (cross-compiled; execute on target host before release)"}`);
  }
} finally { rmSync(stage, { recursive: true, force: true }); }
