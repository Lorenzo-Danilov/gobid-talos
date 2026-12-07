import { afterAll, mock } from "bun:test";
import * as os from "node:os";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";

const realHome = (() => {
  try { return os.userInfo().homedir; } catch { return os.homedir(); }
})();
const realProjects = join(realHome, ".talos", "projects");

function listProjects(): Set<string> {
  try { return new Set(readdirSync(realProjects)); } catch { return new Set(); }
}

const before = listProjects();
const root = realpathSync(mkdtempSync(join(os.tmpdir(), "talos-test-home-")));
const tmp = join(root, "tmp");
mkdirSync(tmp);
const fakeHome = () => root;
const fakeTmp = () => tmp;

process.env["HOME"] = root;
process.env["USERPROFILE"] = root;
process.env["TALOS_CONFIG_DIR"] = join(root, ".talos");
process.env["TMPDIR"] = tmp;
process.env["TEMP"] = tmp;
process.env["TMP"] = tmp;
process.env["TALOS_TEST_REAL_HOME"] = realHome;

const realOs = { ...os };
const patched = { ...realOs, homedir: fakeHome, tmpdir: fakeTmp };
mock.module("node:os", () => ({ ...patched, default: patched }));

function ownedByThisProcess(name: string): boolean {
  const match = /^(.+)-([a-f0-9]{24})$/.exec(name);
  if (!match) return false;
  const cwd = join(tmp, match[1]!);
  const canonical = process.platform === "win32" ? cwd.toLowerCase() : cwd;
  return createHash("sha256").update(canonical).digest("hex").slice(0, 24) === match[2];
}

function cleanup(): void {
  try { rmSync(root, { recursive: true, force: true }); } catch { }
}

afterAll(() => {
  const leaked = [...listProjects()].filter((name) => !before.has(name) && ownedByThisProcess(name));
  for (const name of leaked) rmSync(join(realProjects, name), { recursive: true, force: true });
  cleanup();
  if (leaked.length) {
    throw new Error(`un test ha scritto nella config dir reale (${realProjects}): ${leaked.slice(0, 5).join(", ")}`);
  }
});
process.on("exit", () => { if (existsSync(root)) cleanup(); });
