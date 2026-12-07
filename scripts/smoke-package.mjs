import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repository = fileURLToPath(new URL("../", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "talos-package-smoke-"));
const npmCli = process.env.npm_execpath ?? join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
const npm = process.platform === "win32" ? [process.execPath, [npmCli]] : ["npm", []];
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: repository, encoding: "utf8", ...options });
  if (result.error || result.status !== 0) throw new Error(`${command} failed: ${result.error?.message ?? result.stderr}`);
  return result.stdout;
}
try {
  run(npm[0], [...npm[1], "run", "build"]);
  const packed = JSON.parse(run(npm[0], [...npm[1], "pack", "--ignore-scripts", "--pack-destination", temp, "--json"]));
  const artifact = packed[0];
  const entries = artifact.files.map(file => file.path);
  for (const required of ["dist/index.js", "dist/sdk.js", "dist/core/update-check.js"]) {
    if (!entries.includes(required)) throw new Error(`Missing packaged file: ${required}`);
  }
  if (entries.some(path => !path.startsWith("dist/") && !["package.json", "README.md", "LICENSE"].includes(path))) {
    throw new Error("Unexpected source or local file in public package");
  }
  const prefix = join(temp, process.platform === "win32" ? "global é %TALOS_PATH_TEST%" : "global");
  run(npm[0], [...npm[1], "install", "--global", "--prefix", prefix, "--ignore-scripts", "--no-audit", "--no-fund", join(temp, artifact.filename)]);
  const modules = process.platform === "win32" ? join(prefix, "node_modules") : join(prefix, "lib/node_modules");
  const root = join(modules, "@gobidgroup/talos");
  const entry = join(root, "dist/index.js");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const { finalizeCliInstallation } = await import(pathToFileURL(join(root, "dist/core/cli-installation.js")).href);
  finalizeCliInstallation(root, pkg.version);
  const version = run(process.execPath, [entry, "--version"]).trim();
  if (!version.endsWith(pkg.version)) throw new Error(`Unexpected version: ${version}`);
  const help = run(process.execPath, [entry, "--help"]);
  if (!help.includes("--print")) throw new Error("Packaged CLI help failed");
  run(process.execPath, ["--input-type=module", "--eval", "await import(process.argv[1])", pathToFileURL(join(root, "dist/sdk.js")).href]);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(path|systemroot|windir|comspec|pathext|temp|tmp)$/i.test(key)));
  const doctor = spawnSync(process.execPath, [entry, "--doctor", "--json"], {
    cwd: temp, encoding: "utf8", env: { ...env, HOME: temp, USERPROFILE: temp, TALOS_NO_GLOBAL_CONFIG: "1" },
  });
  if (![0, 1].includes(doctor.status) || !Array.isArray(JSON.parse(doctor.stdout).checks)) throw new Error(`Packaged doctor failed: ${doctor.stderr}`);
  for (const alias of ["talos"]) {
    if (process.platform === "win32") {
      if (!readFileSync(join(prefix, `${alias}.cmd`), "utf8").includes("dist\\index.js")) throw new Error(`Invalid ${alias} shim`);
    } else if (realpathSync(join(prefix, "bin", alias)) !== realpathSync(entry)) {
      throw new Error(`Invalid ${alias} link`);
    }
  }
  if (process.platform === "win32") {
    const shadow = join(temp, "old node");
    mkdirSync(shadow);
    writeFileSync(join(shadow, "node.cmd"), "@exit /b 77\r\n");
    const currentPath = Object.entries(process.env).find(([key]) => key.toLowerCase() === "path")?.[1] ?? "";
    const pathEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== "path"));
    const output = run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Restricted", "-Command", "talos --version; exit $LASTEXITCODE"], {
      cwd: temp, env: { ...pathEnv, Path: [prefix, shadow, currentPath].join(";") },
    });
    if (!output.trim().endsWith(pkg.version)) throw new Error("talos did not resolve from PATH under the default restricted PowerShell policy");
  }
  if (process.argv[2]) {
    mkdirSync(process.argv[2], { recursive: true });
    copyFileSync(join(temp, artifact.filename), join(process.argv[2], artifact.filename));
  }
  console.log(`Package smoke passed: ${pkg.name}@${pkg.version}, ${entries.length} files, ${artifact.size} bytes; Node ${process.versions.node}.`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
