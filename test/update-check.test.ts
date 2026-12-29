import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { parseCliArgs } from "../src/core/cli-args.js";
import { checkForTalosUpdate, productionTagCandidates, shouldCheckForUpdate, taggedCommitIsOnBranch, updateFromRelease } from "../src/core/update-check.js";

const api = "https://api.github.com/repos/VascendTechnologies/vascend-talos";
const tags = (...names: string[]) => names.map(name => ({ name }));

const release = (tag_name: unknown) => ({ tag_name, draft: false, prerelease: false });

test("updates compare numeric versions, allow stable after prerelease and never downgrade", () => {
  assert.equal(updateFromRelease("0.9.9", release("v0.10.0"))?.version, "0.10.0");
  assert.equal(updateFromRelease("1.2.3-rc.1", release("v1.2.3"))?.version, "1.2.3");
  for (const [current, next] of [["1.10.0", "1.9.0"], ["2.0.0", "1.99.99"], ["1.0.0", "1.0.0"],
    ["1.0.0+old", "1.0.0+new"], ["1.1.0-rc.1", "1.0.9"], ["dev", "1.0.0"]]) {
    assert.equal(updateFromRelease(current!, release(next)), null, `${current} -> ${next}`);
  }
});

test("unpublished, prerelease and invalid remote versions cannot become updates", () => {
  for (const data of [null, {}, { tag_name: "2.0.0" }, { ...release("2.0.0"), draft: true },
    { ...release("2.0.0"), prerelease: true }, ...["2.0.0-beta.1", "01.2.3", "2.3", "2.0.0\n",
      "2.0.0;echo bad", "2.0.0\u001b[2J", "--help", 123, "9".repeat(200)].map(release)]) {
    assert.equal(updateFromRelease("0.1.0", data), null);
  }
});

test("only interactive CLI startup can check, never help, version, CI or host automation", () => {
  assert.equal(shouldCheckForUpdate(parseCliArgs([]), {}, true, true), true);
  for (const flags of [["--help"], ["--version"], ["--print"], ["--rpc"], ["--doctor"], ["--work"]]) {
    assert.equal(shouldCheckForUpdate(parseCliArgs(flags), {}, true, true), false);
  }
  for (const env of [{ CI: "true" }, { CI: "1" }, { TALOS_NO_UPDATE_CHECK: "1" }]) {
    assert.equal(shouldCheckForUpdate(parseCliArgs([]), env, true, true), false);
  }
  assert.equal(shouldCheckForUpdate(parseCliArgs([]), {}, false, true), false);
  assert.equal(shouldCheckForUpdate(parseCliArgs([]), {}, true, false), false);
});

test("the newest stable tag above the current version that is on Production becomes the update", async () => {
  const urls: string[] = [];
  const update = await checkForTalosUpdate({ currentVersion: "0.1.0", env: { GH_TOKEN: "test-only-token" }, cwd: ".",
    fetch: (async (url, init) => {
      urls.push(String(url));
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-only-token");
      assert.equal(init?.redirect, "error");
      assert.ok(init?.signal);
      if (url === `${api}/tags?per_page=100`) return Response.json(tags("v0.1.0", "v0.3.0", "v0.2.0", "v0.4.0-rc.1", "nightly"));
      if (url === `${api}/compare/v0.3.0...Production`) return Response.json({ status: "diverged" });
      if (url === `${api}/compare/v0.2.0...Production`) return Response.json({ status: "ahead" });
      throw new Error(`unexpected ${url}`);
    }) as typeof fetch,
    run: async () => { throw new Error("gh must not run after successful API responses"); },
  });
  assert.deepEqual(update, { currentVersion: "0.1.0", version: "0.2.0", tag: "v0.2.0" });
  assert.deepEqual(urls, [`${api}/tags?per_page=100`, `${api}/compare/v0.3.0...Production`, `${api}/compare/v0.2.0...Production`]);
});

test("tags outside Production or not newer than the current version never become updates", async () => {
  const update = await checkForTalosUpdate({ currentVersion: "0.2.0", env: {}, cwd: ".",
    fetch: (async url => String(url).endsWith("/tags?per_page=100")
      ? Response.json(tags("v0.1.0", "v0.2.0", "v0.3.0"))
      : Response.json({ status: "behind" })) as typeof fetch,
  });
  assert.equal(update, null);
  assert.deepEqual(productionTagCandidates("0.1.0", tags("v0.2.0", "v0.10.0", "v0.3.0", "v0.4.0")).map(u => u.tag), ["v0.10.0", "v0.4.0", "v0.3.0"]);
  assert.deepEqual(productionTagCandidates("0.1.0", { name: "v1.0.0" }), []);
  assert.equal(taggedCommitIsOnBranch({ status: "identical" }), true);
  for (const status of ["behind", "diverged", undefined]) assert.equal(taggedCommitIsOnBranch({ status }), false);
});

test("private repositories use the authenticated gh CLI when anonymous API access fails", async () => {
  const calls: string[][] = [];
  const update = await checkForTalosUpdate({ currentVersion: "0.1.0", env: {}, cwd: ".",
    fetch: (async () => new Response("", { status: 404 })) as typeof fetch,
    run: async cmd => {
      calls.push(cmd.args);
      assert.equal(cmd.env.GH_PROMPT_DISABLED, "1");
      assert.ok(cmd.timeoutMs! > 0 && cmd.timeoutMs! <= 2_500);
      return JSON.stringify(cmd.args[3]!.includes("/tags") ? tags("v0.2.0") : { status: "ahead" });
    },
  });
  assert.equal(update?.version, "0.2.0");
  assert.deepEqual(calls, [
    ["api", "--hostname", "github.com", "repos/VascendTechnologies/vascend-talos/tags?per_page=100"],
    ["api", "--hostname", "github.com", "repos/VascendTechnologies/vascend-talos/compare/v0.2.0...Production"],
  ]);
});

test("registry installs discover public npm releases without sending GitHub credentials", async () => {
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const integrity = "sha512-" + createHash("sha512").update("fixture").digest("base64");
  const key = { keyid: "fixture", keytype: "ecdsa-sha2-nistp256", scheme: "ecdsa-sha2-nistp256", expires: null,
    key: pair.publicKey.export({ type: "spki", format: "der" }).toString("base64") };
  const update = await checkForTalosUpdate({ source: "npm", currentVersion: "0.1.0", env: { GH_TOKEN: "must-not-leak" }, cwd: ".", trustedKeys: [key],
    fetch: (async (url, init) => {
      assert.equal(new Headers(init?.headers).has("Authorization"), false);
      if (url === "https://registry.npmjs.org/-/npm/v1/keys") return Response.json({ keys: [key] });
      assert.equal(url, "https://registry.npmjs.org/@vascend%2ftalos/latest");
      return Response.json({ name: "@vascend/talos", version: "0.2.0", dist: { integrity, signatures: [{ keyid: "fixture",
        sig: sign("sha256", Buffer.from(`@vascend/talos@0.2.0:${integrity}`), pair.privateKey).toString("base64") }] } });
    }) as typeof fetch,
    run: async () => { throw new Error("registry installs must not query private GitHub releases"); },
  });
  assert.equal(update?.version, "0.2.0");
});

test("an unsigned latest version never reaches the update prompt", async () => {
  const update = await checkForTalosUpdate({ source: "npm", currentVersion: "0.1.0", env: {}, cwd: ".",
    fetch: (async () => Response.json({ name: "@vascend/talos", version: "99.0.0" })) as typeof fetch,
  });
  assert.equal(update, null);
});

test("offline, rate limits, invalid JSON and no release quietly allow startup", async () => {
  for (const result of ["offline", "invalid", "limited", "none"]) {
    const update = await checkForTalosUpdate({ currentVersion: "0.1.0", env: {}, cwd: ".",
      fetch: (async () => {
        if (result === "offline") throw new Error("offline");
        if (result === "invalid") return new Response("not json");
        return new Response("", { status: result === "limited" ? 429 : 404 });
      }) as typeof fetch,
      run: async () => { throw new Error("unavailable"); },
    });
    assert.equal(update, null);
  }
});

test("a stalled release request is aborted within the startup budget", async () => {
  const started = Date.now();
  const update = await checkForTalosUpdate({ currentVersion: "0.1.0", env: {}, cwd: ".", timeoutMs: 80,
    fetch: ((_url, init) => new Promise((_resolve, reject) => {
      init!.signal!.addEventListener("abort", () => reject(new Error("timeout")), { once: true });
    })) as typeof fetch,
    run: async () => { throw new Error("unavailable"); },
  });
  assert.equal(update, null);
  assert.ok(Date.now() - started < 1_000);
});

test("a gh fallback that ignores its timeout still cannot exceed the startup budget", async () => {
  const started = Date.now();
  const update = await checkForTalosUpdate({ currentVersion: "0.1.0", env: {}, cwd: ".", timeoutMs: 200,
    fetch: (async () => new Response("", { status: 404 })) as typeof fetch,
    run: () => new Promise(resolve => setTimeout(() => resolve("[]"), 3_000)),
  });
  assert.equal(update, null);
  assert.ok(Date.now() - started < 1_000, `took ${Date.now() - started} ms`);
});
