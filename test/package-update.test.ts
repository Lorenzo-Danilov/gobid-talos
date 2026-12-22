import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { installPackageUpdate, managerCommand, type PackageManager } from "../src/core/package-update.js";
import { runUpdateCommand, type UpdateCommand } from "../src/core/update-process.js";

const update = { currentVersion: "0.1.0", version: "0.2.0", tag: "0.2.0" };
const command = (manager: PackageManager) => ({ command: manager, args: [] });
const verifiedArchive = join(tmpdir(), "verified-talos-0.2.0.tgz");
const download = async () => ({ path: verifiedArchive, dispose: async () => {} });

test("npm, Bun, pnpm and Yarn install only the verified local archive with scripts disabled", async t => {
  for (const manager of ["npm", "bun", "pnpm", "yarn"] as const) {
    const base = mkdtempSync(join(tmpdir(), "talos package update "));
    t.after(() => rmSync(base, { recursive: true, force: true }));
    const global = manager === "bun" ? join(base, ".bun/install/global") : join(base, manager, "global");
    const modules = join(global, "node_modules");
    const root = join(modules, "gobidgroup-talos");
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "gobidgroup-talos", version: "0.1.0" }));
    const installs: UpdateCommand[] = [];
    const result = await installPackageUpdate(update, { root, download,
      env: { HOME: base, USERPROFILE: base, BUN_INSTALL: join(base, ".bun") },
      managerCommand: candidate => candidate === manager ? command(manager) : null,
      run: async cmd => {
        assert.equal(cmd.command, manager);
        if (cmd.inherit) {
          installs.push(cmd);
          writeFileSync(join(root, "package.json"), JSON.stringify({ name: "gobidgroup-talos", version: update.version }));
          return "";
        }
        return manager === "yarn" ? global : modules;
      },
    });
    assert.deepEqual(result, { ok: true });
    assert.equal(installs.length, 1);
    assert.ok(installs[0]!.args.includes(verifiedArchive));
    assert.ok(installs[0]!.args.includes("--ignore-scripts"));
    assert.ok(installs[0]!.args.includes("--registry=https://registry.npmjs.org"));
    assert.equal(installs[0]!.cwd, base);
  }
});

test("a custom npm prefix from the installer is preserved during updates", async t => {
  const base = mkdtempSync(join(tmpdir(), "talos custom prefix "));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const modules = process.platform === "win32" ? join(base, "node_modules") : join(base, "lib/node_modules");
  const root = join(modules, "gobidgroup-talos");
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "gobidgroup-talos" }));
  const entry = join(root, "dist/index.js");
  writeFileSync(entry, "");
  if (process.platform === "win32") writeFileSync(join(base, "talos.cmd"), '@node "%dp0%\\node_modules\\gobidgroup-talos\\dist\\index.js" %*');
  else { mkdirSync(join(base, "bin")); symlinkSync(entry, join(base, "bin/talos")); }
  let args: readonly string[] = [];
  assert.deepEqual(await installPackageUpdate(update, { root, download, env: { HOME: base, USERPROFILE: base },
    managerCommand: manager => manager === "npm" ? command(manager) : null,
    run: async cmd => {
      if (cmd.inherit) {
        args = cmd.args;
        writeFileSync(join(root, "package.json"), JSON.stringify({ name: "gobidgroup-talos", version: update.version }));
        return "";
      }
      return join(base, "different-global-prefix");
    },
  }), { ok: true });
  assert.deepEqual(args.slice(-2), ["--prefix", base]);
});

test("a package manager success without the requested installed version never claims an update succeeded", async t => {
  const base = mkdtempSync(join(tmpdir(), "talos unchanged update "));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "node_modules/gobidgroup-talos");
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "gobidgroup-talos", version: "0.1.0" }));
  const result = await installPackageUpdate(update, { root, download, env: { HOME: base, USERPROFILE: base },
    managerCommand: manager => manager === "npm" ? command(manager) : null,
    run: async cmd => cmd.inherit ? "" : join(base, "node_modules"),
  });
  assert.deepEqual(result, { ok: false, reason: "install", changed: true });
});

test("a local project dependency is never mistaken for a global installation", async t => {
  const base = mkdtempSync(join(tmpdir(), "talos local dependency "));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "project/node_modules/gobidgroup-talos");
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "gobidgroup-talos" }));
  assert.deepEqual(await installPackageUpdate(update, { root, env: { HOME: base, USERPROFILE: base }, managerCommand: command,
    run: async cmd => {
      assert.equal(cmd.inherit, false, "must not install into an unrelated global prefix");
      return join(base, "other");
    },
  }), { ok: false, reason: "unsupported", changed: false });
});

test("the installed npm command can run without Windows shell wrappers", { timeout: 40_000 }, async () => {
  const npm = managerCommand("npm", process.env);
  assert.ok(npm);
  const version = await runUpdateCommand({ ...npm, args: [...npm.args, "--version"], cwd: process.cwd(), env: process.env, timeoutMs: 30_000 });
  assert.match(version, /^\d+\.\d+\.\d+/);
});
