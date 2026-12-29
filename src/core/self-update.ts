import { parseUpdateVersion } from "./version-compare.js";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FORMER_REPOSITORIES, TALOS_REPOSITORY, TALOS_UPDATE_BRANCH, type TalosUpdate } from "./update-check.js";
import { runUpdateCommand, type UpdateRunner } from "./update-process.js";
import { isTalosPackage } from "./package-names.js";
import { installPackageUpdate } from "./package-update.js";
import { nativeRuntime } from "../distribution/native-runtime.js";
import { dirname } from "node:path";

export const TALOS_INSTALL_ROOT = nativeRuntime() ? dirname(process.execPath) : fileURLToPath(new URL("../../", import.meta.url));
export type UpdateFailure = "unsupported" | "modified" | "diverged" | "version" | "download" | "build" | "install" | "verification";
export type UpdateResult = { readonly ok: true; readonly root?: string } | {
  readonly ok: false;
  readonly reason: UpdateFailure;
  readonly changed: boolean;
};

export async function installTalosUpdate(update: TalosUpdate, options: {
  readonly env: NodeJS.ProcessEnv;
  readonly root?: string;
  readonly run?: UpdateRunner;
  readonly bun?: string;
}): Promise<UpdateResult> {
  if (nativeRuntime() && options.root === undefined) return { ok: false, reason: "unsupported", changed: false };
  const root = options.root ?? TALOS_INSTALL_ROOT;
  const run = options.run ?? runUpdateCommand;
  const env = { ...options.env, GIT_TERMINAL_PROMPT: "0" };
  const git = (...args: string[]) => run({ command: "git", args, cwd: root, env, timeoutMs: 30_000 });
  const target = parseUpdateVersion(update.tag);
  if (!target || target.prerelease || target.version !== update.version) {
    return { ok: false, reason: "version", changed: false };
  }
  if (!existsSync(join(root, ".git"))) return installPackageUpdate(update, { root, env: options.env, run });
  let changed = false;
  try {
    const origin = await git("remote", "get-url", "origin");
    const official = new RegExp(`^(?:https://github\\.com/|git@github\\.com:|ssh://git@github\\.com/)(?:${[TALOS_REPOSITORY, ...FORMER_REPOSITORIES].join("|")})(?:\\.git)?/?$`, "i");
    if (!official.test(origin)) return { ok: false, reason: "unsupported", changed: false };
    if (await git("status", "--porcelain", "--untracked-files=normal")) {
      return { ok: false, reason: "modified", changed: false };
    }
    await git("fetch", "--no-tags", "origin", `refs/tags/${update.tag}`);
    const commit = await git("rev-parse", "--verify", "FETCH_HEAD^{commit}");
    if (!/^[a-f0-9]{40,64}$/.test(commit)) return { ok: false, reason: "version", changed: false };
    const pkg = JSON.parse(await git("show", `${commit}:package.json`)) as Record<string, unknown>;
    if (!isTalosPackage(pkg.name) || pkg.version !== update.version) {
      return { ok: false, reason: "version", changed: false };
    }
    await git("fetch", "--no-tags", "origin", `refs/heads/${TALOS_UPDATE_BRANCH}`);
    const production = await git("rev-parse", "--verify", "FETCH_HEAD^{commit}");
    try { await git("merge-base", "--is-ancestor", commit, production); }
    catch { return { ok: false, reason: "version", changed: false }; }
    try { await git("merge-base", "--is-ancestor", "HEAD", commit); }
    catch { return { ok: false, reason: "diverged", changed: false }; }
    await git("merge", "--ff-only", commit);
    changed = true;
    const bun = options.bun ?? (process.versions.bun ? process.execPath : process.platform === "win32" ? "bun.exe" : "bun");
    for (const args of [["install", "--frozen-lockfile"], ["run", "install:cli"]]) {
      await run({ command: bun, args, cwd: root, env, inherit: true, timeoutMs: 300_000 });
    }
    return { ok: true };
  } catch { return { ok: false, reason: changed ? "build" : "download", changed }; }
}
