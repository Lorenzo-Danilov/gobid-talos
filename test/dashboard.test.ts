import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAdminServer } from "../src/backend/admin-server.js";
import { Sources } from "../src/client/index.js";
import { dashboardKey } from "../src/dashboard/access.js";
import { loadAssets } from "../src/dashboard/assets.js";
import { refusal } from "../src/dashboard/guard.js";
import { createDashboard } from "../src/dashboard/server.js";

const TOKENS = ["first-test-only-token-with-32-characters", "second-test-only-token-with-32-character"];
const asked = { host: "localhost:3220", path: "/api/talos", method: "POST", origin: "http://localhost:3220", site: "same-origin", type: "application/json" };

async function dashboard(t: TestContext, readOnly = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-pannello-"))), pages = join(root, "pagine");
  mkdirSync(join(pages, "_next/static"), { recursive: true });
  for (const [name, text] of [["index.html", "home"], ["memoria.html", "memoria"], ["404.html", "manca"], ["_next/static/a.js", "1"]] as const) writeFileSync(join(pages, name), text);
  writeFileSync(join(root, "segreto.html"), "segreto");
  const admins = await Promise.all(TOKENS.map(async (token, place) => {
    const home = join(root, "casa" + place);
    const admin = createAdminServer({ HOME: home, USERPROFILE: home, TALOS_CONFIG_DIR: join(home, ".talos"), TALOS_BACKEND_MANAGE_TOKEN: token, TALOS_BACKEND_PORT: "0" });
    return { admin, home, url: "http://127.0.0.1:" + (await admin.listen()).port, token };
  }));
  const sources = new Sources([...admins.map(({ url, token }, place) => ({ name: ["Portatile", "Ufficio Città"][place]!, url, token })), { name: "Spento", url: "http://127.0.0.1:9", token: "x" }]);
  const key = dashboardKey(), app = createDashboard({ sources, assets: loadAssets(pages)!, key, readOnly }), port = await app.listen(0), base = "http://127.0.0.1:" + port;
  t.after(async () => { await app.close(); await Promise.all(admins.map(({ admin }) => admin.close())); rmSync(root, { recursive: true, force: true }); });
  const headers = { cookie: `talos-dashboard-${port}=` + key, origin: base, "content-type": "application/json" };
  const call = (operation: string, source: string, fields = {}, extra = {}) => fetch(base + "/api/talos?source=" + source, { method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify({ operation, ...fields }) });
  return { base, port, key, headers, call, admins };
}

test("only the dashboard itself can reach its endpoints", () => {
  assert.equal(refusal(asked), undefined);
  assert.equal(refusal({ ...asked, path: "/memoria", method: "GET", origin: undefined, site: "cross-site", type: undefined }), undefined);
  for (const wrong of [{ host: "evil.example:3220" }, { host: "localhost.evil.example" }, { origin: "http://evil.example" }, { origin: "http://localhost:9999" }, { origin: undefined }, { origin: "null" }, { site: "cross-site" }, { site: "same-site" }, { type: "text/plain" }, { type: undefined }, { method: "PUT" }]) assert.equal(typeof refusal({ ...asked, ...wrong }), "string", JSON.stringify(wrong));
  for (const path of ["/", "/memoria", "//api/talos", "/API/talos"]) assert.equal(typeof refusal({ ...asked, path, origin: "http://evil.example" }), "string");
  assert.equal(typeof refusal({ ...asked, path: "/", method: "GET", host: "evil.example" }), "string");
});

test("the pages are public, the data needs the key of who started it", async t => {
  const { base, port, key, headers } = await dashboard(t);
  assert.equal(await (await fetch(base + "/")).text(), "home");
  assert.equal(await (await fetch(base + "/memoria?chat=1")).text(), "memoria");
  assert.match((await fetch(base + "/_next/static/a.js")).headers.get("cache-control")!, /immutable/);
  const missing = await fetch(base + "/altro");
  assert.deepEqual([missing.status, await missing.text()], [404, "manca"]);
  assert.match(missing.headers.get("content-security-policy")!, /default-src 'self'/);
  assert.equal((await fetch(base + "/api/sources")).status, 401);
  assert.equal((await fetch(base + "/api/sources", { headers: { cookie: `talos-dashboard-${port}=` + "0".repeat(64) } })).status, 401);
  const entry = await fetch(base + "/?key=" + key, { redirect: "manual" }), cookie = entry.headers.get("set-cookie")!;
  assert.deepEqual([entry.status, entry.headers.get("location")], [303, "/"]);
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  const list = await (await fetch(base + "/api/sources", { headers: { cookie: cookie.split(";")[0]! } })).text();
  assert.deepEqual(JSON.parse(list).sources, [{ id: "portatile", name: "Portatile" }, { id: "ufficio-citta", name: "Ufficio Città" }, { id: "spento", name: "Spento" }]);
  for (const token of TOKENS) assert.equal(list.includes(token), false);
  assert.equal((await fetch(base + "/api/sources", { headers: { ...headers, origin: "http://evil.example" } })).status, 403);
  assert.notEqual(dashboardKey(), key);
});

test("a path cannot leave the folder of the pages", async t => {
  const { port } = await dashboard(t);
  for (const path of ["/../segreto.html", "/..%2Fsegreto", "/%2e%2e/segreto.html", "/..%5Csegreto.html", "/%zz"]) {
    const [status, text] = await new Promise<readonly [number, string]>((resolve, reject) => {
      request({ port, host: "127.0.0.1", path }, res => { let body = ""; res.on("data", part => { body += part; }).on("end", () => resolve([res.statusCode!, body])); }).on("error", reject).end();
    });
    assert.deepEqual([status, text], [404, "manca"], path);
  }
});

test("a change goes only to the chosen Talos", async t => {
  const { base, headers, call, admins } = await dashboard(t);
  const { result: { revision } } = await (await call("settings.read", "ufficio-citta")).json() as { readonly result: { readonly revision: string } };
  assert.equal((await call("settings.set", "ufficio-citta", { revision, set: { model: "uno/b" } })).status, 200);
  assert.match(await (await call("settings.read", "ufficio-citta")).text(), /"model":"uno\/b"/);
  assert.doesNotMatch(await (await call("settings.read", "portatile")).text(), /"model":"uno\/b"/);
  assert.throws(() => readFileSync(join(admins[0]!.home, ".talos/config.json")));
  assert.equal((await call("settings.read", "sconosciuta")).status, 404);
  assert.equal((await call("settings.read", "portatile", {}, { "content-type": "text/plain" })).status, 403);
  const off = await call("settings.read", "spento");
  assert.deepEqual([off.status, (await off.json() as { readonly code: string }).code], [502, "offline"]);
  const summary = await (await fetch(base + "/api/summary?source=portatile", { headers })).json() as { readonly chats: number; readonly readOnly: boolean };
  assert.deepEqual([summary.chats, summary.readOnly], [0, false]);
});

test("read only shows everything and changes nothing", async t => {
  const { call } = await dashboard(t, true);
  const { result: { revision } } = await (await call("settings.read", "portatile")).json() as { readonly result: { readonly revision: string } };
  assert.equal((await call("settings.set", "portatile", { revision, set: { model: "uno/b" } })).status, 403);
  assert.doesNotMatch(await (await call("settings.read", "portatile")).text(), /"model":"uno\/b"/);
});

test("a new build of the pages is served without a restart", t => {
  const root = mkdtempSync(join(tmpdir(), "talos-build-")), assets = (writeFileSync(join(root, "index.html"), "prima"), writeFileSync(join(root, "vecchio.css"), "a"), loadAssets(root)!);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  rmSync(join(root, "vecchio.css"));
  writeFileSync(join(root, "nuovo.css"), "b");
  assert.equal(assets.find("/nuovo.css")!.body.toString(), "b");
  assert.equal(assets.find("/vecchio.css"), undefined);
  assert.equal(assets.find("/../nuovo.css"), undefined);
  rmSync(join(root, "nuovo.css"));
  assert.equal(assets.find("/nuovo.css"), undefined);
});
