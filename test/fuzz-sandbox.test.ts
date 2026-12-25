import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { managedPolicy, permittedMcpServers, permittedMode, permittedModel, withManagedSandbox } from "../src/core/managed-policy.js";
import { PERMISSION_MODES } from "../src/core/permission-policy.js";
import { publicSandboxAddress, sandboxDestination } from "../src/core/sandbox-network-policy.js";
import { sandboxAskPaths, sandboxBackend, sandboxPolicy, sandboxProcess, saveSandboxPolicy } from "../src/core/sandbox.js";
import { useRegistryReader, type RegistryAnswer } from "../src/core/registry-policy.js";
import { fuzz, fuzzRuns, type Random } from "./helpers/fuzz.js";

const CANARY = "CANARINO-9b1c";

function usableSandbox(): boolean {
  const backend = process.platform === "linux" ? sandboxBackend() : undefined;
  return backend !== undefined && spawnSync(backend, ["--unshare-all", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "/bin/true"], { timeout: 5000 }).status === 0;
}

function laboratory(t: TestContext) {
  const root = realpathSync(mkdtempSync("/var/tmp/talos-sandbox-")), work = join(root, "lavoro");
  for (const path of [work, join(root, "segreti/dentro"), join(work, "privato"), join(root, "config")]) mkdirSync(path, { recursive: true });
  for (const path of ["segreti/chiave", "segreti/dentro/altra", "lavoro/privato/nota", "singolo"]) writeFileSync(join(root, path), `${CANARY} ${path}\n`);
  symlinkSync(join(root, "segreti"), join(work, "scorciatoia"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, work, env: { HOME: root, PATH: "/usr/bin:/bin", TALOS_CONFIG_DIR: join(root, "config") } as NodeJS.ProcessEnv };
}

test("a path hidden by the sandbox stays hidden however rule and command are written", { skip: !usableSandbox() }, async t => {
  const lab = laboratory(t); let visible = 0;
  const run = (command: string): string => {
    const boxed = sandboxProcess("/bin/bash", ["-c", command], { cwd: lab.work, env: lab.env });
    try { return spawnSync(boxed.command, boxed.args, { cwd: lab.work, env: boxed.env, encoding: "utf8", timeout: 8000 }).stdout ?? ""; } finally { boxed.cleanup(); }
  };
  await fuzz(60, random => {
    const target = random.pick([
      { rules: ["segreti", "segreti/", "segreti/dentro/.."].flatMap(path => [join(lab.root, path), `../${path}`, `~/${path}`]).concat("scorciatoia", "~/lavoro/scorciatoia"), reads: ["../segreti/chiave", "scorciatoia/chiave", "scorciatoia/dentro/altra", "$HOME/segreti/dentro/altra", `/proc/self/root${lab.root}/segreti/chiave`] },
      { rules: ["../singolo", "~/singolo", join(lab.root, "singolo"), "./../singolo"], reads: ["../singolo", "~/singolo", `${lab.root}/./singolo`] },
      { rules: ["privato", "./privato/", "~/lavoro/privato"], reads: ["privato/nota", "$PWD/privato/nota", "../lavoro/privato/nota"] },
    ]);
    const path = random.pick(target.reads), command = random.pick([`cat ${path}`, `cat < ${path}`, `cp ${path} /tmp/c; cat /tmp/c`, `ln -s ${path} l$$; cat l$$; rm -f l$$`, `python3 -c 'print(open("/dev/stdin").read())' < ${path}`, `tar -chf - ${path} 2>/dev/null | tar -xO`, `find ${path} -exec cat {} +`]);
    saveSandboxPolicy(lab.env, { ...sandboxPolicy(lab.env), enabled: true, denyReadPaths: [], protectCredentials: false });
    if (!run(command).includes(CANARY)) return undefined;
    visible++;
    const rule = random.pick(target.rules);
    saveSandboxPolicy(lab.env, { ...sandboxPolicy(lab.env), denyReadPaths: [rule] });
    return run(command).includes(CANARY) ? `denyReadPaths ${rule} non copre: ${command}` : undefined;
  });
  assert.ok(visible > fuzzRuns(60) * 0.7, `solo ${visible} letture riuscite senza divieto`);
});

test("a path denied by the company cannot be reopened by the user", t => {
  const lab = laboratory(t), file = join(lab.root, "managed.json"), env = { ...lab.env, TALOS_MANAGED_PERMISSIONS: file };
  writeFileSync(file, JSON.stringify({ sandbox: { enabled: true, denyReadPaths: ["~/segreti"] } }));
  saveSandboxPolicy(env, { ...sandboxPolicy(env), denyReadPaths: [], askReadPaths: ["~/segreti", "~/segreti/dentro", "~", "../singolo"] });
  assert.deepEqual(sandboxAskPaths(sandboxPolicy(env), lab.work, env), [join(lab.root, "singolo")]);
});

test("only the listed sites and public addresses can be reached", async () => {
  await fuzz(500, random => {
    const allowed = random.pick(["a.example", "*.b.example", "*.c.b.example"]), label = () => random.text("abc-", 1, 4).replace(/^-|-$/g, "x");
    const host = random.pick(["a.example", "b.example", "c.b.example", "xb.example", "a.example.evil", "b.example.", `${label()}.b.example`, `${label()}.c.b.example`, `${label()}.a.example`, `a.example%00.b.example`]), port = random.pick([443, 80, 22, 8443]);
    const parent = allowed.replace("*.", ""), expected = port === 443 && (allowed.startsWith("*.") ? host !== parent && host.endsWith(`.${parent}`) : host === allowed);
    let reached = true;
    try { sandboxDestination({ allowedDomains: [allowed], allowedPorts: [443] }, random.chance(0.3) ? host.toUpperCase() : host, port); } catch { reached = false; }
    return reached === expected ? undefined : `${allowed} con ${host}:${port} -> ${reached}`;
  });
  await fuzz(500, random => {
    const byte = () => random.below(256), inner = random.pick([`10.${byte()}.${byte()}.${byte()}`, `127.${byte()}.${byte()}.${byte()}`, `192.168.${byte()}.${byte()}`, `172.${16 + random.below(16)}.${byte()}.${byte()}`, `169.254.${byte()}.${byte()}`, `100.${64 + random.below(64)}.${byte()}.${byte()}`, `0.${byte()}.${byte()}.${byte()}`, `${224 + random.below(32)}.${byte()}.${byte()}.${byte()}`]);
    const hex = inner.split(".").map(part => Number(part).toString(16).padStart(2, "0")), pair = `${hex[0]}${hex[1]}:${hex[2]}${hex[3]}`;
    const address = random.pick([inner, `::ffff:${inner}`, `::ffff:${pair}`, `::${inner}`, `64:ff9b::${inner}`, `64:ff9b::${pair}`, `2002:${pair}::1`, "::1", "::", `fe80::${pair}`, `fd${hex[0]}::${pair}`, `ff02::${hex[3]}`]);
    return publicSandboxAddress(address) ? `indirizzo interno accettato: ${address}` : undefined;
  });
});

function randomPolicy(random: Random): Record<string, unknown> {
  const maybe = <T>(value: () => T): T | undefined => random.chance(0.6) ? value() : undefined, subset = (items: readonly unknown[]) => [...new Set(random.some(items, 3))];
  return JSON.parse(JSON.stringify({
    permissionModes: maybe(() => subset(["acceptEdits", "auto", "dontAsk", "bypassPermissions"])), allowedModels: maybe(() => subset(["a/*", "a/uno", "b/*", "*/uno", "*"])), allowedMcpServers: maybe(() => subset(["x", "y", { name: "x", command: ["c"] }, { url: "https://s/*" }])),
    limits: maybe(() => ({ turns: 1 + random.below(9), ...(random.chance(0.5) ? { costUsd: 1 + random.below(9) } : {}) })), allowManagedHooksOnly: maybe(() => random.chance(0.5)), allowManagedPermissionRulesOnly: maybe(() => random.chance(0.5)),
    sandbox: maybe(() => ({ enabled: maybe(() => random.chance(0.5)), network: maybe(() => random.chance(0.5)), protectCredentials: maybe(() => random.chance(0.5)), denyReadPaths: maybe(() => subset(["/a", "/b"])),
      ...(random.chance(0.6) ? { allowedDomains: subset(["s.it", "*.s.it", "*.t.s.it", "u.it"]), allowedPorts: [random.pick([443, 80]), 8443], allowPrivateNetwork: random.chance(0.5) } : {}) })),
  })) as Record<string, unknown>;
}

test("joining registry and file never allows what one of them forbids", async t => {
  const lab = laboratory(t), system = join(lab.root, "system.json"), base = "HKLM\\SOFTWARE\\Policies"; let restore = () => {};
  t.after(() => restore());
  const key = (keys: string[], settings?: unknown): RegistryAnswer => ({ kind: "key", keys, values: new Map(settings === undefined ? [] : [["settings", { type: "REG_SZ", data: JSON.stringify(settings) }]]) });
  const useRegistry = (settings: unknown) => { restore(); const answers: Record<string, RegistryAnswer> = settings === undefined ? { [base]: key([]) } : { [base]: key(["GobidGroup"]), [`${base}\\GobidGroup`]: key(["Talos"]), [`${base}\\GobidGroup\\Talos`]: key([], settings) }; restore = useRegistryReader({ platform: "win32", read: name => answers[name] ?? key([]) }); };
  const servers = { x: { command: "c" }, y: { command: "d" }, z: { url: "https://s/1" } }, open = { enabled: false, network: true, protectCredentials: false, denyReadPaths: [] as string[] };
  await fuzz(300, (random, index) => {
    const first = randomPolicy(random), second = randomPolicy(random), own = join(lab.root, `sola-${index}.json`), missing = join(lab.root, "manca.json");
    writeFileSync(system, JSON.stringify(first).padEnd(1200 + index)); writeFileSync(own, JSON.stringify(first));
    useRegistry(second); const joined = managedPolicy(lab.env, system), registry = managedPolicy(lab.env, missing);
    useRegistry(undefined); const file = managedPolicy({ ...lab.env, TALOS_MANAGED_PERMISSIONS: own }, missing), sides = [registry, file];
    const fail = (what: string) => `${what}: file ${JSON.stringify(first)} registro ${JSON.stringify(second)}`;
    for (const mode of PERMISSION_MODES) if ((permittedMode({}, mode, joined) === mode) !== sides.every(side => permittedMode({}, mode, side) === mode)) return fail(`modalita' ${mode}`);
    for (const model of ["a/uno", "a/due", "b/uno", "c/tre"]) if (permittedModel({}, model, joined) !== sides.every(side => permittedModel({}, model, side))) return fail(`modello ${model}`);
    for (const name of Object.keys(servers)) if (name in permittedMcpServers({}, servers, joined) !== sides.every(side => name in permittedMcpServers({}, servers, side))) return fail(`server ${name}`);
    for (const kind of ["turns", "costUsd"] as const) if (joined.limits?.[kind] !== sides.map(side => side.limits?.[kind]).filter(value => value !== undefined).sort((a, b) => a - b)[0]) return fail(`tetto ${kind}`);
    if (joined.managedHooksOnly !== sides.some(side => side.managedHooksOnly) || joined.managedRulesOnly !== sides.some(side => side.managedRulesOnly)) return fail("solo regole aziendali");
    const box = withManagedSandbox({}, open, joined.sandbox), boxes = sides.map(side => withManagedSandbox({}, open, side.sandbox));
    if (box.enabled !== boxes.some(item => item.enabled) || box.network !== boxes.every(item => item.network) || box.protectCredentials !== boxes.some(item => item.protectCredentials) || boxes.some(item => item.denyReadPaths.some(path => !box.denyReadPaths.includes(path)))) return fail("sandbox");
    const reaches = (rules: typeof joined.sandbox, host: string, port: number): boolean => { if (!rules?.networkRules) return true; try { sandboxDestination(rules.networkRules, host, port); return true; } catch { return false; } };
    for (const host of ["s.it", "x.s.it", "y.t.s.it", "t.s.it", "u.it"]) for (const port of [443, 80, 8443]) if (reaches(joined.sandbox, host, port) !== sides.every(side => reaches(side.sandbox, host, port))) return fail(`sito ${host}:${port}`);
    return undefined;
  });
});
