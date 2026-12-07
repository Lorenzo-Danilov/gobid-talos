#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const skipBuild = process.argv.includes("--skip-build");
const results = [];

function run(command, args, options = {}) {
  const res = spawnSync(command, args, { encoding: "utf8", ...options });
  if (res.error) throw new Error(`${command}: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`${command} ${args.join(" ")} (exit ${res.status})\n${(res.stderr || res.stdout || "").trim()}`);
  return (res.stdout || "").trim();
}

function step(label, action) {
  try {
    const detail = action();
    results.push({ label, ok: true, detail });
  } catch (err) {
    results.push({ label, ok: false, detail: err instanceof Error ? err.message : String(err) });
  }
}

const isWsl = Boolean(process.env.WSL_DISTRO_NAME) && existsSync("/mnt/c/Windows/System32/cmd.exe");
const WIN_CWD = "/mnt/c";

function win(...args) {
  return run("cmd.exe", ["/d", "/c", ...args], { cwd: WIN_CWD }).replace(/\r/g, "");
}

function toWin(path) {
  return run("wslpath", ["-w", path]);
}

function toWsl(path) {
  return run("wslpath", ["-u", path]);
}

function removeBlockedPowerShellShims(userProfile) {
  const policy = run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Get-ExecutionPolicy"], { cwd: WIN_CWD }).replace(/\r/g, "").trim();
  if (!/^(Restricted|AllSigned)$/i.test(policy)) return;
  const npmBin = join(userProfile, "AppData", "Roaming", "npm");
  rmSync(join(npmBin, "talos.ps1"), { force: true });
}

if (!skipBuild) {
  step("Build del repository", () => {
    run("npm", ["run", "build"], { cwd: ROOT, stdio: ["ignore", "ignore", "pipe"] });
    return DIST;
  });
}
if (!existsSync(join(DIST, "index.js"))) {
  console.error("dist/index.js mancante: esegui prima la build.");
  process.exit(1);
}
results.push({ label: "WSL/Linux (dist)", ok: true, detail: join(DIST, "index.js") });

if (isWsl) {
  const userProfile = toWsl(win("echo", "%USERPROFILE%"));
  step("Windows cmd/PowerShell (npm globale)", () => {
    const tmp = mkdtempSync(join(userProfile, "AppData", "Local", "Temp", "talos-sync-"));
    try {
      const name = run("npm", ["pack", "--ignore-scripts", "--silent", "--pack-destination", tmp], { cwd: ROOT }).split("\n").pop();
      const tarball = toWin(join(tmp, name));
      if (/\s/.test(tarball)) throw new Error(`percorso con spazi non supportato: ${tarball}`);
      win("npm", "install", "-g", tarball, "--no-audit", "--no-fund");
      removeBlockedPowerShellShims(userProfile);
      return win("npm", "ls", "-g", "@gobidgroup/talos", "--depth=0").split("\n").find((l) => l.includes("@gobidgroup/talos")) ?? "installato";
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
}

for (const r of results) console.log(`${r.ok ? "OK  " : "ERR "} ${r.label}: ${r.detail}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
