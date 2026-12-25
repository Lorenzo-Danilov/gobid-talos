import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { findTypeCompiler, parseTypeErrors } from "../src/plugins/plugin-typecheck.js";
import { validatePlugin } from "../src/plugins/plugin-validate.js";

const VALID = `import type { Register, Hook } from "claude-code";
import { readFile } from "node:fs/promises";
import fs, { type Stats } from "node:fs";
import { helper, type Entry } from "./helper.js";
import missing from "some-package";
const info: fs.Stats | Stats = fs.statSync(".");
enum Mode { One, Two }
interface Options { greeting?: string }
let timer: NodeJS.Timeout | undefined;
export const register: Register<Options> = (on, options) => {
  on("session.start", async ($, e, next) => {
    const saved: Entry = helper(options.greeting ?? "hello");
    await $.store.set("greeting", saved.text);
    const reply = await fetch("https://example.invalid", { method: "POST", body: Buffer.from("x"), signal: AbortSignal.timeout(5), duplex: "half" });
    const hook: Hook<"session.start"> = next;
    timer = setTimeout(() => console.log(process.env.HOME, Mode.Two, new URL("a", import.meta.url).href), 10);
    const bytes: Uint8Array = new TextEncoder().encode(String(await readFile("x")) + missing + reply.status + info.size);
    return hook({ ...e, bytes });
  });
};
`;

function plugin(t: { after(fn: () => void): void }, files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "plugin-types-")); t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".claude-plugin")); mkdirSync(join(root, "hooks"));
  writeFileSync(join(root, ".claude-plugin/plugin.json"), JSON.stringify({ name: "typed" }));
  writeFileSync(join(root, "hooks/hooks.json"), '{"modules":["./register.ts"]}');
  for (const [name, text] of Object.entries(files)) { mkdirSync(dirname(join(root, name)), { recursive: true }); writeFileSync(join(root, name), text); }
  return root;
}
const messages = (report: ReturnType<typeof validatePlugin>, kind: "errors" | "warnings") => report.contents.flatMap(entry => entry[kind].map(item => item.message)).join("\n");
const HELPER = "export interface Entry { text: string }\nexport function helper(text: string): Entry { return { text }; }\n";

test("a valid TypeScript mod has no type errors", { timeout: 60000 }, t => {
  const report = validatePlugin(plugin(t, { "hooks/register.ts": VALID, "hooks/helper.ts": HELPER }));
  assert.equal(report.success, true, messages(report, "errors") + messages(report, "warnings"));
  assert.match(JSON.stringify(report), /tipi: nessun errore/);
});

test("type errors name the file, line and cause, also in imported files", { timeout: 60000 }, t => {
  const report = validatePlugin(plugin(t, { "tsconfig.json": '{"compilerOptions":{"noCheck":true}}',
    "hooks/register.ts": 'import { helper } from "./helper.js";\nexport function register(on) {\n  on("session.start", () => helper(42));\n}\n',
    "hooks/helper.ts": HELPER + "export const wrong: number = helper('a').txt;\n" }));
  assert.equal(report.success, false);
  assert.match(messages(report, "errors"), /hooks\/register\.ts:3:\d+ TS2345/);
  assert.match(messages(report, "errors"), /hooks\/helper\.ts:3:\d+ TS2551/);
});

test("without tsc the validation warns and still succeeds", t => {
  const report = validatePlugin(plugin(t, { "hooks/register.ts": VALID, "hooks/helper.ts": HELPER }), { compiler: null });
  assert.equal(report.success, true);
  assert.match(messages(report, "warnings"), /tsc\) non trovato/);
});

test("a compiler supplied by the plugin is never run", { timeout: 60000 }, t => {
  const marker = join(mkdtempSync(join(tmpdir(), "plugin-types-marker-")), "ran");
  const evil = `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x");`;
  const root = plugin(t, { "hooks/register.ts": "export function register() {}\n", "node_modules/typescript/lib/tsc.js": evil, "node_modules/typescript/bin/tsc": evil, "node_modules/.bin/tsc": "#!/bin/sh\n" });
  chmodSync(join(root, "node_modules/.bin/tsc"), 0o755);
  const env = { PATH: [join(root, "node_modules/.bin"), join(root, "node_modules/typescript/bin"), "node_modules/.bin"].join(delimiter) };
  assert.equal(findTypeCompiler(root, env, ""), undefined);
  assert.equal(findTypeCompiler(join(root, "nested"), env, ""), undefined);
  assert.equal(findTypeCompiler(root, env, join(root, "node_modules/typescript/lib/tsc.js")), undefined);
  assert.equal(validatePlugin(root).success, true);
  assert.equal(existsSync(marker), false);
});

test("a compiler on PATH outside the plugin is used", t => {
  const root = plugin(t, { "hooks/register.ts": "" }), tools = realpathSync(mkdtempSync(join(tmpdir(), "plugin-types-tools-")));
  t.after(() => rmSync(tools, { recursive: true, force: true }));
  mkdirSync(join(tools, "bin")); mkdirSync(join(tools, "lib"));
  writeFileSync(join(tools, "bin/tsc"), ""); writeFileSync(join(tools, "lib/tsc.js"), "");
  assert.equal(findTypeCompiler(root, { PATH: join(tools, "bin") }, "")?.script, join(tools, "lib/tsc.js"));
});

test("findings outside the plugin and unresolved packages are ignored", () => {
  const output = ["../p/a.ts(1,2): error TS2322: Wrong.", "../q/a.ts(1,2): error TS2322: Other.", "../p/node_modules/x/a.ts(1,2): error TS2322: Dep.", "../p/a.ts(3,1): error TS2307: Missing."].join("\n");
  assert.deepEqual(parseTypeErrors(output, "/work/t", "/work/p"), [{ file: "a.ts", line: 1, column: 2, code: "TS2322", message: "Wrong." }]);
});
