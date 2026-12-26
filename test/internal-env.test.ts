import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { internalEnvironment } from "../src/core/internal-env.js";
import { runGit } from "../src/gobidgroup/worktree.js";

const FAKE = ["finto", "valore", "123456"].join("-");

test("i git interni perdono le chiavi ma conservano cio' che serve all'accesso", () => {
  const env = { PATH: "/bin", HOME: "/h", DEMO_API_KEY: FAKE, AWS_SECRET_ACCESS_KEY: FAKE, GITHUB_TOKEN: FAKE, DB_PASSWORD: FAKE, SSH_PRIVATE_KEY: FAKE,
    DATABASE_URL: "postgres://utente:" + FAKE + "@db/app", HTTPS_PROXY: "http://utente:" + FAKE + "@proxy:1", SSH_AUTH_SOCK: "/s", GIT_ASKPASS: "/a", GIT_CONFIG_KEY_0: "a.b", GIT_CONFIG_VALUE_0: "c", MIO: "x" };
  const local = internalEnvironment(env, { GIT_OPTIONAL_LOCKS: "0" });
  assert.deepEqual(Object.keys(local).sort(), ["GIT_ASKPASS", "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0", "GIT_OPTIONAL_LOCKS", "HOME", "HTTPS_PROXY", "MIO", "PATH", "SSH_AUTH_SOCK"]);
  const remote = internalEnvironment(env, {}, { remote: true });
  assert.equal(remote["GITHUB_TOKEN"], FAKE);
  assert.equal(remote["DEMO_API_KEY"], undefined);
  assert.equal(internalEnvironment({ ...env, TALOS_GIT_KEEP_ENV: "DB_PASSWORD" })["DB_PASSWORD"], FAKE);
  assert.equal(env.DEMO_API_KEY, FAKE);
});

test("il git dei worktree non riceve le variabili segrete", { skip: process.platform === "win32" }, async t => {
  const dir = mkdtempSync(join(tmpdir(), "talos-internal-env-")), out = join(dir, "env.txt"), fake = join(dir, "git");
  writeFileSync(fake, "#!/bin/sh\nenv > '" + out + "'\n"); chmodSync(fake, 0o755);
  const previous = { PATH: process.env["PATH"], TOKEN: process.env["DEMO_TOKEN"] };
  t.after(() => {
    process.env["PATH"] = previous.PATH; if (previous.TOKEN === undefined) delete process.env["DEMO_TOKEN"]; else process.env["DEMO_TOKEN"] = previous.TOKEN;
    rmSync(dir, { recursive: true, force: true });
  });
  process.env["PATH"] = dir + delimiter + previous.PATH; process.env["DEMO_TOKEN"] = FAKE;
  assert.equal((await runGit(dir, ["status"])).code, 0);
  const seen = readFileSync(out, "utf8");
  assert.match(seen, /^PATH=/m); assert.ok(!seen.includes(FAKE));
});
