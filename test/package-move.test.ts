import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { archiveName, FORMER_PACKAGE, modulesFolder, packageFolder, registryArchivePath, TALOS_PACKAGE, type TalosPackageName } from "../src/core/package-names.js";
import { installPackageUpdate, type PackageManager } from "../src/core/package-update.js";
import { newestPackageUpdate } from "../src/core/update-check.js";
import type { UpdateCommand } from "../src/core/update-process.js";

const update = { currentVersion: "0.1.0", version: "0.2.0", tag: "v0.2.0", packageName: TALOS_PACKAGE } as const;

function writePackage(root: string, name: TalosPackageName, version: string): void {
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ name, version }));
  writeFileSync(join(root, "dist/index.js"), "");
}

function installation(manager: PackageManager) {
  const base = mkdtempSync(join(realpathSync(tmpdir()), "talos package move "));
  const global = manager === "bun" ? join(base, ".bun/install/global") : join(base, manager);
  const modules = join(global, "node_modules"), root = packageFolder(modules, FORMER_PACKAGE);
  writePackage(root, FORMER_PACKAGE, "0.1.0");
  return { base, global, modules, root, env: { HOME: base, USERPROFILE: base, BUN_INSTALL: join(base, ".bun") } };
}

const archive = (names: string[]) => async (version: string, options?: { name?: TalosPackageName }) => {
  names.push(`${options?.name}@${version}`);
  return { path: join(tmpdir(), "verified.tgz"), dispose: async () => {} };
};

test("every package manager installs the new package before the former one is removed", async t => {
  for (const manager of ["npm", "bun", "pnpm", "yarn"] as const) {
    const place = installation(manager), commands: UpdateCommand[] = [], names: string[] = [];
    t.after(() => rmSync(place.base, { recursive: true, force: true }));
    const target = packageFolder(place.modules, TALOS_PACKAGE);
    const result = await installPackageUpdate(update, { root: place.root, env: place.env, download: archive(names),
      managerCommand: candidate => candidate === manager ? { command: manager, args: [] } : null,
      run: async command => {
        if (command.args.includes("remove")) {
          assert.ok(existsSync(target), "the new package must already be there");
          commands.push(command);
          rmSync(place.root, { recursive: true });
          return "";
        }
        if (!command.inherit) return manager === "yarn" ? place.global : place.modules;
        assert.ok(existsSync(place.root), "the former package must still be there");
        commands.push(command);
        writePackage(target, TALOS_PACKAGE, update.version);
        return "";
      },
    });
    assert.deepEqual(result, { ok: true, root: target });
    assert.deepEqual(names, ["opentalos@0.2.0"]);
    assert.equal(existsSync(place.root), false);
    assert.equal(commands[0]!.args.includes("--force"), manager === "npm");
    assert.equal(commands.length, manager === "npm" ? 1 : 2);
    if (manager !== "npm") assert.ok(commands[1]!.args.includes(FORMER_PACKAGE));
  }
});

test("a failed move keeps the former package and reports the failure", async t => {
  for (const behaviour of ["throws", "does nothing"] as const) {
    const place = installation("npm");
    t.after(() => rmSync(place.base, { recursive: true, force: true }));
    const result = await installPackageUpdate(update, { root: place.root, env: place.env, download: archive([]),
      managerCommand: manager => manager === "npm" ? { command: manager, args: [] } : null,
      run: async command => {
        if (!command.inherit) return place.modules;
        if (behaviour === "throws") throw new Error("offline");
        return "";
      },
    });
    assert.deepEqual(result, { ok: false, reason: "install", changed: true });
    assert.equal(JSON.parse(readFileSync(join(place.root, "package.json"), "utf8")).version, "0.1.0");
  }
});

test("a requested version is looked up in the installed package first and then in the new one", async t => {
  const place = installation("npm"), names: string[] = [];
  t.after(() => rmSync(place.base, { recursive: true, force: true }));
  const { packageName: _packageName, ...requested } = update;
  const result = await installPackageUpdate(requested, { root: place.root, env: place.env,
    managerCommand: manager => manager === "npm" ? { command: manager, args: [] } : null,
    download: async (version, options) => {
      names.push(String(options?.name));
      if (options?.name === FORMER_PACKAGE) throw new Error("not published");
      return archive([])(version, options);
    },
    run: async command => {
      if (command.inherit) writePackage(packageFolder(place.modules, TALOS_PACKAGE), TALOS_PACKAGE, update.version);
      return place.modules;
    },
  });
  assert.deepEqual(names, [FORMER_PACKAGE, TALOS_PACKAGE]);
  assert.equal(result.ok, true);
});

test("the scoped package recognizes a custom npm prefix and updates in place", { skip: process.platform === "win32" }, async t => {
  const base = mkdtempSync(join(realpathSync(tmpdir()), "talos scoped prefix "));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = packageFolder(join(base, "lib/node_modules"), TALOS_PACKAGE);
  writePackage(root, TALOS_PACKAGE, "0.1.0");
  mkdirSync(join(base, "bin"));
  symlinkSync(join(root, "dist/index.js"), join(base, "bin/talos"));
  let args: readonly string[] = [];
  assert.deepEqual(await installPackageUpdate(update, { root, env: { HOME: base }, download: archive([]),
    managerCommand: manager => manager === "npm" ? { command: manager, args: [] } : null,
    run: async command => {
      if (!command.inherit) return join(base, "elsewhere");
      args = command.args;
      writePackage(root, TALOS_PACKAGE, update.version);
      return "";
    },
  }), { ok: true });
  assert.deepEqual(args.slice(-2), ["--prefix", base]);
  assert.equal(args.includes("--force"), false);
  assert.ok(lstatSync(join(base, "bin/talos")).isSymbolicLink());
});

test("the newest signed release wins and the new package wins a tie", async () => {
  const latest = (versions: Partial<Record<TalosPackageName, string>>) => async (name: TalosPackageName) => {
    if (!versions[name]) throw new Error("unavailable");
    return versions[name]!;
  };
  const find = (versions: Partial<Record<TalosPackageName, string>>, installed: TalosPackageName = FORMER_PACKAGE) =>
    newestPackageUpdate("0.1.35", installed, latest(versions)).then(found => found && `${found.packageName}@${found.version}`);
  assert.equal(await find({ [TALOS_PACKAGE]: "0.1.14", [FORMER_PACKAGE]: "0.1.35" }), null);
  assert.equal(await find({ [TALOS_PACKAGE]: "0.1.14", [FORMER_PACKAGE]: "0.1.36" }), "gobidgroup-talos@0.1.36");
  assert.equal(await find({ [TALOS_PACKAGE]: "0.1.36", [FORMER_PACKAGE]: "0.1.35" }), "opentalos@0.1.36");
  assert.equal(await find({ [TALOS_PACKAGE]: "0.1.36", [FORMER_PACKAGE]: "0.1.36" }), "opentalos@0.1.36");
  assert.equal(await find({ [TALOS_PACKAGE]: "0.1.36" }), "opentalos@0.1.36");
  assert.equal(await find({ [FORMER_PACKAGE]: "0.1.40" }, TALOS_PACKAGE), null);
  assert.equal(await find({}), null);
});

test("folders and archives follow the name of each package", () => {
  const modules = join(tmpdir(), "node_modules");
  for (const name of [TALOS_PACKAGE, FORMER_PACKAGE] as const) {
    assert.equal(modulesFolder(packageFolder(modules, name), name), modules);
    assert.equal(modulesFolder(`${packageFolder(modules, name)}/`, name), modules);
    assert.equal(modulesFolder(join(dirname(modules), "other", "talos"), name), null);
  }
  assert.equal(archiveName(TALOS_PACKAGE, "0.2.0"), "opentalos-0.2.0.tgz");
  assert.equal(archiveName(FORMER_PACKAGE, "0.2.0"), "gobidgroup-talos-0.2.0.tgz");
  assert.equal(registryArchivePath(TALOS_PACKAGE, "0.2.0"), "opentalos/-/opentalos-0.2.0.tgz");
  assert.equal(registryArchivePath(FORMER_PACKAGE, "0.2.0"), "gobidgroup-talos/-/gobidgroup-talos-0.2.0.tgz");
});
