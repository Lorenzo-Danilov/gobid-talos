import { foldPathCase } from "./path-inside.js";
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { homeDirFromEnv } from "./env-paths.js";
import type { TalosUpdate } from "./update-check.js";
import { runUpdateCommand, type UpdateCommand, type UpdateRunner } from "./update-process.js";
import type { UpdateResult } from "./self-update.js";
import { downloadVerifiedPackage } from "./signed-release.js";
import { finalizeCliInstallation } from "./cli-installation.js";
import { FORMER_PACKAGE, modulesFolder, packageFolder, packageNameAt, TALOS_PACKAGE, type TalosPackageName } from "./package-names.js";

export type PackageManager = "npm" | "bun" | "pnpm" | "yarn";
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
    return foldPathCase(realpathSync(a)) === foldPathCase(realpathSync(b));
  } catch { return false; }
}

function npmPrefix(root: string, name: TalosPackageName): string | null {
  const modules = modulesFolder(root, name);
  if (!modules) return null;
  const prefix = process.platform === "win32" ? dirname(modules) : dirname(dirname(modules));
  if (process.platform !== "win32") {
    return samePath(join(prefix, "bin", "talos"), join(root, "dist", "index.js")) ? prefix : null;
  }
  try {
    return /node_modules[\\/](?:gobidgroup-talos|@vascend[\\/]talos)[\\/]dist[\\/]index\.js/i.test(readFileSync(join(prefix, "talos.cmd"), "utf8"))
      ? prefix : null;
  } catch { return null; }
}

export function packageUpdateArgs(manager: PackageManager, target: string, prefix?: string): readonly string[] {
  const security = ["--ignore-scripts", `--registry=${REGISTRY}`];
  if (manager === "npm") return ["install", "--global", target, ...security, "--no-audit", "--no-fund", ...(prefix ? ["--prefix", prefix] : [])];
  if (manager === "yarn") return ["global", "add", target, ...security];
  return ["add", "--global", target, ...security];
}

async function removeFormer(manager: PackageManager, root: string, run: (args: readonly string[]) => Promise<string>): Promise<void> {
  if (manager === "npm") rmSync(root, { recursive: true, force: true });
  else if (manager === "yarn") await run(["global", "remove", FORMER_PACKAGE]);
  else await run(["remove", "--global", FORMER_PACKAGE]);
}

type Download = typeof downloadVerifiedPackage;

async function firstVerified(names: readonly TalosPackageName[], version: string, download: Download): Promise<{ name: TalosPackageName; artifact: Awaited<ReturnType<Download>> } | null> {
  for (const name of names) {
    try { return { name, artifact: await download(version, { name }) }; } catch { continue; }
  }
  return null;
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
  const installed = packageNameAt(root);
  if (!installed) return { ok: false, reason: "unsupported", changed: false };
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
    let modules: string | undefined;
    try {
      if (manager === "bun") {
        modules = join(env.BUN_INSTALL ?? join(homeDirFromEnv(env), ".bun"), "install", "global", "node_modules");
      } else if (manager === "yarn") {
        modules = join(await run(command(["global", "dir"])), "node_modules");
      } else {
        modules = await run(command(["root", "--global"]));
        if (manager === "npm" && !samePath(root, packageFolder(modules, installed))) {
          prefix = npmPrefix(root, installed) ?? undefined;
          modules = prefix ? modulesFolder(root, installed) ?? undefined : undefined;
        }
      }
    } catch { continue; }
    if (!modules || !samePath(root, packageFolder(modules, installed))) continue;
    const names = update.packageName ? [update.packageName] : installed === FORMER_PACKAGE ? [FORMER_PACKAGE, TALOS_PACKAGE] as const : [TALOS_PACKAGE] as const;
    const release = await firstVerified(names, update.version, options.download ?? downloadVerifiedPackage);
    if (!release) return { ok: false, reason: "verification", changed: false };
    const { artifact } = release, moves = release.name !== installed, target = moves ? packageFolder(modules, release.name) : root;
    try {
      await run(command([...packageUpdateArgs(manager, artifact.path, prefix), ...(moves && manager === "npm" ? ["--force"] : [])], true));
      if (packageNameAt(target) !== release.name) throw new Error("The requested Talos package was not installed.");
      finalizeCliInstallation(target, update.version);
      if (!moves) return { ok: true };
      await removeFormer(manager, root, args => run({ ...command(args), timeoutMs: 60_000 })).catch(() => {});
      return { ok: true, root: target };
    } catch { return { ok: false, reason: "install", changed: true }; }
    finally { await artifact.dispose(); }
  }
  return { ok: false, reason: "unsupported", changed: false };
}
