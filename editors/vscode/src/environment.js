"use strict";

const { execFile } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");

function runGit(args, cwd) {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd, timeout: 8000, maxBuffer: 1024 * 1024, windowsHide: true }, (error, stdout) => {
      if (error) reject(error);
      else resolve(String(stdout));
    });
  });
}

function parseBranch(text) {
  const result = { branch: null, upstream: null, ahead: 0, behind: 0 };
  for (const line of String(text).split("\n")) {
    if (line.startsWith("# branch.head ")) {
      const head = line.slice(14).trim();
      result.branch = head === "(detached)" ? null : head;
    } else if (line.startsWith("# branch.upstream ")) {
      result.upstream = line.slice(18).trim();
    } else if (line.startsWith("# branch.ab ")) {
      const counts = /\+(\d+) -(\d+)/.exec(line);
      if (counts) {
        result.ahead = Number(counts[1]);
        result.behind = Number(counts[2]);
      }
    }
  }
  return result;
}

function repoName(remote) {
  const text = String(remote || "").trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && !/^[^/\\]+@[^:/]+:/.test(text)) return null;
  const match = /[:/]([^/:]+\/[^/]+?)(?:\.git)?\/?$/.exec(text);
  return match ? match[1] : null;
}

function shortPath(directory, home) {
  if (!home) return directory;
  const inside = path.relative(home, directory);
  if (!inside) return "~";
  return inside.startsWith("..") || path.isAbsolute(inside) ? directory : `~${path.sep}${inside}`;
}

function machineLabel(env, hostname) {
  return env.WSL_DISTRO_NAME ? `${hostname} \u00b7 WSL ${env.WSL_DISTRO_NAME}` : hostname;
}

async function optional(promise, fallback) {
  try {
    return await promise;
  } catch {
    return fallback;
  }
}

async function readEnvironment(cwd, options = {}) {
  const run = options.run || runGit;
  const machine = machineLabel(options.env || process.env, options.hostname || os.hostname());
  if (!cwd) return { machine, cwd: null, folder: "", parent: "", repo: null };
  const directory = path.resolve(cwd);
  const home = options.home === undefined ? os.homedir() : options.home;
  const base = { machine, cwd: directory, folder: path.basename(directory), parent: shortPath(path.dirname(directory), home) };
  const root = await optional(run(["rev-parse", "--show-toplevel"], directory), null);
  if (!root || !root.trim()) return { ...base, repo: null };
  const top = root.trim();
  const [status, remote] = await Promise.all([
    run(["status", "--porcelain=v2", "--branch", "--untracked-files=no"], top),
    optional(run(["remote", "get-url", "origin"], top), ""),
  ]);
  return { ...base, repo: { root: top, name: repoName(remote) || path.basename(top), ...parseBranch(status) } };
}

module.exports = { readEnvironment, parseBranch, repoName, machineLabel, shortPath };
