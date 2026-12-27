import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Sources, TalosError, type TalosSource } from "../src/client/index.js";
import { checkSources, readSources } from "../src/client/sources.js";

function folders(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-fonti-"))), homes = ["uno", "due"].map(name => join(root, name));
  for (const home of homes) mkdirSync(join(home, ".talos"), { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { PATH: process.env["PATH"], HOME: homes[0], USERPROFILE: homes[0], SystemRoot: process.env["SystemRoot"] };
  return { root, homes, env };
}
const refused = (list: unknown, reason: RegExp, secrets = true): void => assert.throws(() => checkSources(list, secrets), (error: TalosError) => error.code === "SOURCES" && reason.test(error.message));

test("a list of sources is checked before anything starts", () => {
  refused([], /almeno un Talos/);
  refused([{ url: "https://a.example" }], /nome/);
  refused([{ name: "Ufficio" }, { name: "ufficio " }], /gia' questo nome/);
  refused([{ name: "a", porta: 1 }], /sconosciuto porta/);
  refused([{ name: "a", url: "https://a.example" }], /tokenEnv/);
  refused([{ name: "a", url: "https://a.example", tokenEnv: "T", home: "/x" }], /url .* oppure home/);
  refused([{ name: "a", token: "x" }], /insieme a url/);
  refused([{ name: "a", url: "https://a.example", token: "x" }], /non scrivere il token/, false);
});

test("without a list there is this computer, and a saved list is found in the Talos folder", t => {
  const { homes, env, root } = folders(t), saved = join(homes[0]!, ".talos", "sources.json"), list: readonly TalosSource[] = [{ name: "Portatile" }, { name: "Server", url: "https://talos.example", tokenEnv: "CHIAVE" }];
  assert.deepEqual(readSources(env), [{ name: "Questo computer" }]);
  writeFileSync(saved, JSON.stringify(list));
  assert.deepEqual(new Sources(undefined, { env }).names, ["Portatile", "Server"]);
  writeFileSync(saved, "{");
  assert.throws(() => readSources(env), /JSON valido/);
  assert.throws(() => readSources(env, join(root, "manca.json")), /leggere/);
});

test("a remote source needs https and its own token", async t => {
  const { env } = folders(t), sources = new Sources([{ name: "Vuota", url: "https://talos.example", tokenEnv: "CHIAVE" }, { name: "Chiara", url: "http://talos.example", token: "x" }], { env });
  await assert.rejects(sources.get("Vuota"), { code: "TOKEN" });
  await assert.rejects(sources.get("Chiara"), { code: "INSECURE" });
  await assert.rejects(sources.get("Altra"), { code: "SOURCES" });
  assert.throws(() => sources.talos("Vuota"), { code: "SOURCES" });
});

test("two Talos on this computer start alone, stay separate and close together", async t => {
  const { homes, env } = folders(t), sources = new Sources([{ name: "Uno" }, { name: "Due", home: homes[1]! }, { name: "Spento", url: "http://127.0.0.1:9", token: "x" }], { env });
  t.after(() => sources.close());
  const second = await sources.get("Due"), { revision } = await second.call<{ readonly revision: string }>("settings.read");
  await second.call("settings.set", { revision, set: { model: "uno/b" } });
  assert.match(readFileSync(join(homes[1]!, ".talos", "config.json"), "utf8"), /uno\/b/);
  const answers = await sources.callAll<{ readonly settings: Readonly<Record<string, unknown>> }>("settings.read");
  assert.equal(JSON.stringify(answers["Due"]).includes('"model":"uno/b"'), true);
  assert.equal(JSON.stringify(answers["Uno"]).includes('"model":"uno/b"'), false);
  assert.equal(answers["Uno"]?.ok, true);
  assert.deepEqual([answers["Spento"]?.ok, answers["Spento"]?.ok === false && answers["Spento"].code], [false, "OFFLINE"]);
  const chat = sources.talos("Due");
  await assert.doesNotReject(chat.request("capabilities"));
  await chat.close();
  const { url } = await sources.open("Due");
  await sources.close();
  await assert.rejects(fetch(url));
  await assert.rejects(sources.get("Uno"), { code: "CLOSED" });
});

test("an old Talos is recognised before it is started", async t => {
  const { root, env } = folders(t), old = join(root, "vecchio.cjs"), trace = join(root, "avviato");
  writeFileSync(old, `if (process.argv.includes("--help")) console.log("Talos"); else require("node:fs").writeFileSync(${JSON.stringify(trace)}, "");`);
  const sources = new Sources(undefined, { env, command: [process.execPath, old] });
  await assert.rejects(sources.get(), { code: "PROTOCOL" });
  await assert.rejects(sources.dashboard({ open: false }), { code: "PROTOCOL" });
  assert.equal(existsSync(trace), false);
});
