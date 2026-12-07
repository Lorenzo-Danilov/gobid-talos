"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const FALLBACK_DIRS = [".gobidgroup-terminal/bin", ".bun/bin", ".local/bin", ".npm-global/bin"];

function isExecutable(file, statFn) {
  try {
    return statFn(file).isFile();
  } catch {
    return false;
  }
}

function bundledTalosPath(extensionDir, platform) {
  if (!extensionDir) return null;
  return path.join(extensionDir, "bin", platform === "win32" ? "talos.exe" : "talos");
}

function resolveTalosCommand(configured, env, options) {
  const statFn = (options && options.stat) || fs.statSync;
  const home = (options && options.home) || os.homedir();
  const platform = (options && options.platform) || process.platform;
  const name = String(configured || "").trim() || "talos";
  if (name.includes("/") || name.includes("\\")) return isExecutable(name, statFn) ? name : null;
  const bundled = name === "talos" ? bundledTalosPath(options && options.extensionDir, platform) : null;
  if (bundled && isExecutable(bundled, statFn)) return bundled;
  const suffixes = platform === "win32" ? [".cmd", ".exe", ""] : [""];
  const pathDirs = String((env && env.PATH) || "").split(path.delimiter).filter(Boolean);
  const dirs = [...pathDirs, ...FALLBACK_DIRS.map((dir) => path.join(home, dir)), "/usr/local/bin"];
  for (const dir of dirs) {
    for (const suffix of suffixes) {
      const candidate = path.join(dir, name + suffix);
      if (isExecutable(candidate, statFn)) return candidate;
    }
  }
  return null;
}

function buildTalosArgs(settings, sessionId, continueLast) {
  const args = ["--rpc"];
  if (settings.model) args.push("--model", settings.model);
  if (sessionId) args.push("--resume", sessionId);
  else if (continueLast) args.push("--continue");
  for (const extra of settings.extraArgs || []) {
    if (typeof extra === "string" && extra.trim()) args.push(extra);
  }
  return args;
}

function buildTalosEnv(baseEnv, extraEnv) {
  const env = { ...baseEnv };
  delete env.ELECTRON_RUN_AS_NODE;
  for (const [key, value] of Object.entries(extraEnv || {})) {
    if (typeof value === "string") env[key] = value;
  }
  return env;
}

module.exports = { resolveTalosCommand, bundledTalosPath, buildTalosArgs, buildTalosEnv };
