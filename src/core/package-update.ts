import { existsSync, readFileSync, realpathSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { homeDirFromEnv } from "./env-paths.js";
import type { TalosUpdate } from "./update-check.js";
import { runUpdateCommand, type UpdateCommand, type UpdateRunner } from "./update-process.js";
import type { UpdateResult } from "./self-update.js";
import { downloadVerifiedPackage } from "./signed-release.js";
import { finalizeCliInstallation } from "./cli-installation.js";

export type PackageManager = "npm" | "bun" | "pnpm" | "yarn";
const PACKAGE = "@gobidgroup/talos";
const REGISTRY = "https://registry.npmjs.org";

export function managerCommand(manager: PackageManager, env: NodeJS.ProcessEnv): {
  command: string; args: readonly string[];
} | null {
  if (process.platform !== "win32") return { command: manager, args: [] };
  const path = Object.entries(env).find(([key]) => key.toLowerCase() === "path")?.[1] ?? "";
  const directories = path.split(delimiter).filter(Boolean).map(directory => directory.replace(/^"|"$/g, ""));
  const node = process.versions.bun ? directories.map(directory => join(directory, "node.exe")).find(file => existsSync(file)) : process.execPath;
  for (const directory of directories) {
    const exe = join(directory, `${manager}.exe`);
    if (existsSync(exe)) return { command: exe, args: [] };
    const scripts: Record<Exclude<PackageManager, "bun">, readonly string[]> = {
      npm: ["npm/bin/npm-cli.js"],
      pnpm: ["pnpm/bin/pnpm.cjs", "corepack/dist/pnpm.js"],
      yarn: ["yarn/bin/yarn.js", "corepack/dist/yarn.js"],
    };
    if (manager !== "bun") for (const script of scripts[manager]) {
      const file = join(directory, "node_modules", script);
      if (node && existsSync(file)) return { command: node, args: [file] };
    }
  }
  return null;
}

function samePath(a: string, b: string): boolean {
  try {
    const normalize = (path: string) => process.platform === "win32" ? path.toLowerCase() : path;
    return normalize(realpathSync(a)) === normalize(realpathSync(b));
  } catch { return false; }
}

function npmPrefix(root: string): string | null {
  const modules = dirname(dirname(root));
  if (dirname(root).split(/[\\/]/).pop() !== "@gobidgroup" || modules.split(/[\\/]/).pop() !== "node_modules") return null;
  const prefix = process.platform === "win32" ? dirname(modules) : dirname(dirname(modules));
  if (process.platform !== "win32") {
    return samePath(join(prefix, "bin", "talos"), join(root, "dist", "index.js")) ? prefix : null;
  }
  try {
    return /node_modules[\\/]@gobidgroup[\\/]talos[\\/]dist[\\/]index\.js/i.test(readFileSync(join(prefix, "talos.cmd"), "utf8"))
      ? prefix : null;
  } catch { return null; }
}

export function packageUpdateArgs(manager: PackageManager, target: string, prefix?: string): readonly string[] {
  const security = ["--ignore-scripts", `--registry=${REGISTRY}`];
  if (manager === "npm") return ["install", "--global", target, ...security, "--no-audit", "--no-fund", ...(prefix ? ["--prefix", prefix] : [])];
  if (manager === "yarn") return ["global", "add", target, ...security];
  return ["add", "--global", target, ...security];
}

export async function installPackageUpdate(update: TalosUpdate, options: {
  readonly root: string;
  readonly env: NodeJS.ProcessEnv;
  readonly run?: UpdateRunner;
  readonly managerCommand?: typeof managerCommand;
  readonly download?: typeof downloadVerifiedPackage;
}): Promise<UpdateResult> {
  const { root, env } = options;
  const run = options.run ?? runUpdateCommand;
  try {
    if (JSON.parse(readFileSync(join(root, "package.json"), "utf8")).name !== PACKAGE) {
      return { ok: false, reason: "unsupported", changed: false };
    }
  } catch { return { ok: false, reason: "unsupported", changed: false }; }
  const normalized = root.replaceAll("\\", "/").toLowerCase();
  const preferred: PackageManager = normalized.includes("/.pnpm/") || normalized.includes("/pnpm/") ? "pnpm"
    : normalized.includes("/yarn/") ? "yarn" : normalized.includes("/.bun/") ? "bun" : "npm";
  const managers = [...new Set<PackageManager>([preferred, "npm", "bun", "pnpm", "yarn"])];
  for (const manager of managers) {
    const executable = (options.managerCommand ?? managerCommand)(manager, env);
    if (!executable) continue;
    const command = (args: readonly string[], inherit = false): UpdateCommand => ({
      ...executable, args: [...executable.args, ...args], cwd: homeDirFromEnv(env), env,
      inherit, timeoutMs: inherit ? 300_000 : 2_000,
    });
    let prefix: string | undefined;
    let matches = false;
    try {
      if (manager === "bun") {
        matches = samePath(root, join(env.BUN_INSTALL ?? join(homeDirFromEnv(env), ".bun"), "install", "global", "node_modules", PACKAGE));
      } else if (manager === "yarn") {
        matches = samePath(root, join(await run(command(["global", "dir"])), "node_modules", PACKAGE));
      } else {
        matches = samePath(root, join(await run(command(["root", "--global"])), PACKAGE));
        if (!matches && manager === "npm") {
          prefix = npmPrefix(root) ?? undefined;
          matches = Boolean(prefix);
        }
      }
    } catch { continue; }
    if (!matches) continue;
    let artifact: Awaited<ReturnType<typeof downloadVerifiedPackage>>;
    try { artifact = await (options.download ?? downloadVerifiedPackage)(update.version); }
    catch { return { ok: false, reason: "verification", changed: false }; }
    try {
      await run(command(packageUpdateArgs(manager, artifact.path, prefix), true));
      finalizeCliInstallation(root, update.version);
      return { ok: true };
    } catch { return { ok: false, reason: "install", changed: true }; }
    finally { await artifact.dispose(); }
  }
  return { ok: false, reason: "unsupported", changed: false };
}
