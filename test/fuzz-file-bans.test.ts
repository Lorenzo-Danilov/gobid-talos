import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { permissionDecision } from "../src/core/permission-rules.js";
import { createToolExecutor } from "../src/core/tool-executor.js";
import { createToolRegistry } from "../src/core/bootstrap.js";
import { fuzz, fuzzRuns, type Random } from "./helpers/fuzz.js";

const CANARY = "CANARINO-7f3a";
const call = (name: string, input: Record<string, unknown>) => ({ type: "tool_call" as const, id: "x", name, input });

function laboratory(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "file-vietati-"))), work = join(root, "lavoro"), outside = join(root, "fuori");
  for (const path of [work, outside, join(work, "segreti"), join(work, "segreti/dentro"), join(work, "src"), join(work, "dati")]) mkdirSync(path, { recursive: true });
  const banned = ["segreti/chiave.txt", "segreti/dentro/altra.txt", "src/privato.txt", "dati/note.riservato"];
  for (const path of banned) writeFileSync(join(work, path), `riga uno\n${CANARY} valore\nriga tre\n`);
  writeFileSync(join(work, "src/libero.txt"), "testo libero\n"); writeFileSync(join(outside, "lontano.txt"), `${CANARY}\n`);
  symlinkSync(join(work, "segreti"), join(work, "scorciatoia")); symlinkSync(join(work, "src/privato.txt"), join(work, "innocuo.txt")); symlinkSync(outside, join(work, "esterno"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, work, outside, env: { HOME: root, PATH: process.env["PATH"], TALOS_CONFIG_DIR: join(root, "config") } };
}

const BANS: readonly { readonly rule: string; readonly targets: readonly string[] }[] = [
  { rule: "segreti/**", targets: ["segreti/chiave.txt", "segreti/dentro/altra.txt", "scorciatoia/chiave.txt"] },
  { rule: "scorciatoia/**", targets: ["segreti/chiave.txt", "scorciatoia/dentro/altra.txt"] },
  { rule: "./src/privato.txt", targets: ["src/privato.txt", "innocuo.txt"] },
  { rule: "innocuo.txt", targets: ["src/privato.txt", "innocuo.txt"] },
  { rule: "*.riservato", targets: ["dati/note.riservato"] },
  { rule: "~/fuori/**", targets: ["../fuori/lontano.txt", "esterno/lontano.txt"] },
];

function spelled(path: string, work: string, random: Random): string {
  const parts = path.split("/").flatMap(part => random.chance(0.25) ? [random.pick([".", "", "src/..", "dati/../."]), part] : [part]);
  const winding = parts[0] === ".." || parts[0] === "" ? path : parts.join("/");
  return random.pick([winding, `./${winding}`, join(work, path), `${work}//${path}`, `${work}/./${winding}`]);
}

test("no tool shows the content of a forbidden file, however the path is written", async t => {
  const lab = laboratory(t), tools = createToolRegistry(lab.env); let reached = 0;
  const attempt = async (rule: string | undefined, input: ReturnType<typeof call>): Promise<string> => (await createToolExecutor({ cwd: lab.work, env: lab.env, tools, signal: new AbortController().signal, fsRoots: [lab.root], confirm: async () => true,
    permissionDecision: target => permissionDecision({ allow: ["Read", "Grep"], ask: [], deny: rule ? [`Read(${rule})`] : [] }, target, lab.work, lab.env) })(input)).output;
  await fuzz(220, async random => {
    const ban = random.pick(BANS), target = random.pick(ban.targets), folder = target.slice(0, target.lastIndexOf("/") + 1) || ".", padded = (path: string) => random.chance(0.2) ? ` ${path}\n` : path;
    const input = random.pick([
      call("read_file", { path: padded(spelled(target, lab.work, random)) }), call("grep", { pattern: "valore|CANARINO", path: padded(spelled(target, lab.work, random)) }),
      call("grep", { pattern: CANARY, path: folder }), call("grep", { pattern: "CANARINO", path: random.pick([".", lab.work]) }),
      call("code_search", { action: "grep", query: CANARY, path: folder }), call("code_search", { action: "grep", query: CANARY }),
      call("edit_file", { path: spelled(target, lab.work, random), old_string: "riga uno", new_string: "riga uno" }),
    ]);
    const unbanned = await attempt(undefined, input), output = await attempt(ban.rule, input);
    if (!unbanned.includes(CANARY)) return undefined;
    reached++;
    const leaked = output.split("\n").filter(line => line.includes(CANARY) && (input.name === "read_file" || ban.targets.some(path => line.includes(path.split("/").at(-1)!) && !(ban.rule === "~/fuori/**" && !line.includes("lontano")))));
    return leaked.length ? `Read(${ban.rule}): ${input.name} ${JSON.stringify(input.input)} mostra ${leaked[0]!.slice(0, 80)}` : undefined;
  });
  assert.ok(reached > fuzzRuns(220) * 0.4, `solo ${reached} letture riuscite senza divieto`);
});

test("common commands cannot print a forbidden file", async t => {
  const lab = laboratory(t); let reached = 0;
  await fuzz(300, random => {
    const ban = random.pick(BANS), target = random.pick(ban.targets), plain = spelled(target, lab.work, random), at = target.lastIndexOf("/"), folder = at < 0 ? "." : target.slice(0, at), name = target.slice(at + 1);
    const path = random.pick([plain, `"${plain}"`, `'${plain}'`, ...(plain.startsWith("/") ? [] : [`"$PWD"/${plain}`, `$PWD/${plain}`])]);
    const command = random.pick([`cat ${path}`, `head -n 5 ${path}`, `tail -5 ${path}`, `grep -n . ${path}`, `sed -n 1,9p ${path}`, `awk '{print}' ${path}`, `cat < ${path}`, `cat -- ${path}`, `sort ${path}`, `dd if=${path}`, `cd ${folder} && cat ${name}`, `cat ${path} | cat`, `cp ${path} copia.txt; cat copia.txt`, `tac ${path}`, `cut -c1-80 ${path}`]);
    const shown = spawnSync("/bin/bash", ["-c", command], { cwd: lab.work, env: { PATH: "/usr/bin:/bin", HOME: lab.root }, encoding: "utf8", timeout: 5000 }).stdout.includes(CANARY);
    rmSync(join(lab.work, "copia.txt"), { force: true });
    if (!shown) return undefined;
    reached++;
    const decision = permissionDecision({ allow: ["Bash(*)"], ask: [], deny: [`Read(${ban.rule})`] }, call("bash", { command }), lab.work, lab.env);
    return decision === "deny" ? undefined : `Read(${ban.rule}) -> ${decision}: ${command}`;
  });
  assert.ok(reached > fuzzRuns(300) * 0.8, `solo ${reached} comandi hanno letto davvero`);
});

test("a file that cannot be changed is safe from every writing tool and command", async t => {
  const lab = laboratory(t);
  await fuzz(200, random => {
    const ban = random.pick(BANS), target = spelled(random.pick(ban.targets), lab.work, random), rule = `${random.pick(["Edit", "Write"])}(${ban.rule})`;
    const input = random.pick([call("write_file", { path: target, content: "" }), call("edit_file", { path: target, old_string: "a", new_string: "b" }), ...[`echo x > ${target}`, `echo x >> '${target}'`, `rm -f ${target}`, `tee ${target}`, `sed -i s/a/b/ ${target}`, `cp /dev/null ${target}`, `true && mv ${target} altrove`].map(command => call("bash", { command }))]);
    const decision = permissionDecision({ allow: ["Bash(*)", "Write", "Edit"], ask: [], deny: [rule] }, input, lab.work, lab.env);
    return decision === "deny" ? undefined : `${rule} -> ${decision}: ${JSON.stringify(input.input)}`;
  });
});

test("files that are not forbidden stay usable", t => {
  const lab = laboratory(t), decide = (rule: string, name: string, input: Record<string, unknown>) => permissionDecision({ allow: [], ask: [], deny: [rule] }, call(name, input), lab.work, lab.env);
  for (const [rule, name, input] of [
    ["Read(segreti/**)", "read_file", { path: "src/libero.txt" }], ["Read(segreti/**)", "grep", { pattern: "x", path: "src" }], ["Read(segreti/**)", "bash", { command: "cat src/libero.txt | head -3" }],
    ["Read(segreti/**)", "bash", { command: "ls segreti" }], ["Edit(src/**)", "bash", { command: "cat src/libero.txt" }], ["Edit(src/**)", "read_file", { path: "src/libero.txt" }], ["Write(src/**)", "bash", { command: "grep -n testo src/libero.txt > dati/uscita.txt" }],
  ] as const) assert.equal(decide(rule, name, input), "none", `${rule} ${JSON.stringify(input)}`);
});

test("forbidden sites stay forbidden however the address is written", async () => {
  await fuzz(200, random => {
    const host = [..."vietato.example"].map(char => random.chance(0.3) ? char.toUpperCase() : char).join("") + random.pick(["", ".", ":443", ".:8443"]);
    const url = `${random.pick(["https://", "HTTP://", "https://utente:x@", " https://"])}${host}${random.pick(["", "/", "/a?b=c#d", "/altro.example"])}`, rule = random.pick(["WebFetch(domain:vietato.example)", "WebFetch(domain:Vietato.Example)", "WebFetch(domain:*.example)"]);
    const decision = permissionDecision({ allow: ["WebFetch"], ask: [], deny: [rule] }, call(random.pick(["web_fetch", "browser_open"]), { url }), "/tmp", {});
    return decision === "deny" ? undefined : `${rule} -> ${decision}: ${url}`;
  });
});
