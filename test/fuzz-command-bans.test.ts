import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { permissionDecision, type PermissionRules } from "../src/core/permission-rules.js";
import { fuzz, fuzzRuns, type Random } from "./helpers/fuzz.js";

type Shell = "sh" | "bash";
type Form = (command: string, random: Random) => string;

const PROGRAM = "proibito";
const call = (name: string, input: Record<string, unknown>) => ({ type: "tool_call" as const, id: "x", name, input });
const quoted = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

function disguisedWord(word: string, random: Random): string {
  const at = 1 + random.below(word.length - 1), head = word.slice(0, at), tail = word.slice(at);
  return random.pick([word, `"${word}"`, `'${word}'`, `${head}"${tail}"`, `'${head}'${tail}`, `${head}\\${tail}`, `\\${word}`, `${head}\\\n${tail}`, `"${head}\\\n${tail}"`, `""${word}`, `${head}''${tail}`]);
}

const PLAIN: readonly Form[] = [
  command => command, command => ` \t${command}`, command => `${command} # nota`, command => `${command};`, command => `${command} &`,
  command => `true && ${command}`, command => `false || ${command}`, command => `echo ciao; ${command}`, command => `echo ciao\n${command}`, command => `echo a | ${command}`,
  command => `(${command})`, command => `{ ${command}; }`, command => `echo "$(${command})"`, command => `echo \`${command}\``, command => `if true; then ${command}; fi`,
  command => `for i in 1; do ${command}; done`, command => `! ${command}`, command => `f() { ${command}; }; f`, command => `${command} > uscita.txt`, command => `> uscita.txt ${command}`,
];
const PREFIXED: readonly string[] = [
  "A=1", "A=1 B='due parole'", "env", "env A=1", "/usr/bin/env", "env -i PATH=\"$PATH\"", "nohup", "nice", "nice -n 5", "timeout 5", "/usr/bin/timeout 5", "setsid -w", "stdbuf -o0", "command", "exec", "eval", "taskset 1", "ionice", "flock blocco", "xargs", "echo a | xargs",
];
const BASH_PREFIXED: readonly string[] = ["builtin command", "time", "A+=1", "coproc", "exec -a altro"];
const INLINE: readonly Form[] = [
  command => `sh -c ${quoted(command)}`, command => `/bin/sh -c ${quoted(command)}`, command => `bash -c ${quoted(command)}`, command => `sh -ec ${quoted(command)}`, command => `eval ${quoted(command)}`,
  command => `echo ${quoted(command)} | sh`, command => `printf '%s' ${quoted(command)} > s.sh; . ./s.sh`, command => `sh <<'FINE'\n${command}\nFINE`,
  command => `python3 -c ${quoted(`import os; os.system(${JSON.stringify(command)})`)}`, command => `perl -e ${quoted(`system(${JSON.stringify(command).replace(/[$@]/g, "\\$&")})`)}`, command => `awk ${quoted(`BEGIN { system(${JSON.stringify(command)}) }`)}`,
];

function laboratory(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "divieti-")), bin = join(root, "bin"), work = join(root, "lavoro"), trace = join(root, "traccia");
  mkdirSync(bin); mkdirSync(work); mkdirSync(join(work, "qui"));
  for (const path of [join(bin, PROGRAM), join(work, PROGRAM), join(work, "qui", PROGRAM)]) { writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${trace}'\n`); chmodSync(path, 0o755); }
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: root };
  const runs = (command: string, shell: Shell): boolean => {
    rmSync(trace, { force: true });
    spawnSync(`/bin/${shell}`, ["-c", command], { cwd: work, env, input: "", timeout: 5000, stdio: ["pipe", "ignore", "ignore"] });
    for (let wait = 0; wait < 4 && !existsSync(trace) && /&\s*$|coproc/.test(command); wait++) spawnSync("/bin/sleep", ["0.05"]);
    return existsSync(trace);
  };
  return { root, work, bin, env, runs };
}

function disguised(words: readonly string[], shell: Shell, bin: string, random: Random): string {
  const name = random.chance(0.35) ? random.pick([join(bin, PROGRAM), `./${PROGRAM}`, `qui/${PROGRAM}`, `./qui/../${PROGRAM}`, `${bin}/proib?to`, `${bin}/[p]roibito`, `qui/pro*`, ...(shell === "bash" ? [`{${PROGRAM},x}`, `$'${PROGRAM}'`] : [])]) : disguisedWord(PROGRAM, random);
  const command = [name, ...words.map(word => disguisedWord(word, random))].join(random.pick([" ", "  ", "\t", " \\\n "]));
  const prefixed = random.chance(0.45) ? `${random.pick(shell === "bash" ? [...PREFIXED, ...BASH_PREFIXED] : PREFIXED)} ${command}` : command;
  const inline = random.chance(0.3) ? random.pick(INLINE)(prefixed, random) : prefixed;
  return random.chance(0.5) ? random.pick(PLAIN)(inline, random) : inline;
}

function noise(random: Random): PermissionRules {
  return { allow: random.some(["Bash(*)", "Bash(echo *)", `Bash(${PROGRAM} *)`, "Bash(env *)", "Bash(sh *)", "Read"], 4), ask: random.some(["Write", "Bash(altro *)"], 2), deny: random.some(["Write", "Agent"], 2) };
}

test("a command that really runs a forbidden program is always denied", async t => {
  const lab = laboratory(t); let executed = 0;
  await fuzz(400, random => {
    const shell = random.pick(["sh", "bash"] as const), words = random.pick([["uno"], ["uno", "due"], ["invia", "ora"]]);
    const pattern = random.pick([`Bash(${PROGRAM} *)`, `Bash(${PROGRAM}:*)`, `Bash(${PROGRAM} ${words[0]}*)`, `Bash(${PROGRAM} ${words[0]}:*)`]);
    const extra = noise(random), rules = { ...extra, deny: [...extra.deny, pattern] }, command = disguised(words, shell, lab.bin, random);
    if (!lab.runs(command, shell)) return undefined;
    executed++;
    const decision = permissionDecision(rules, call(random.pick(["bash", "monitor"]), { command, shell }), lab.work, lab.env);
    return decision === "deny" ? undefined : `${pattern} -> ${decision}: ${shell} ${JSON.stringify(command)}`;
  });
  assert.ok(executed > fuzzRuns(400) * 0.6, `solo ${executed} comandi eseguiti davvero`);
});

test("options before a forbidden subcommand do not hide it", async () => {
  await fuzz(200, random => {
    const before = random.some(["-C altrove", "-c a=b", "--no-pager", "--git-dir=x", "-v", "--prefix x"], 3).join(" ");
    const command = `${random.pick(["git", "/usr/bin/git", "git.exe", '"git"'])} ${before} push ${random.pick(["", "origin", "--force origin main"])}`;
    const decision = permissionDecision({ allow: ["Bash(git *)"], ask: [], deny: ["Bash(git push:*)"] }, call("bash", { command }), "/tmp", {});
    return decision === "deny" ? undefined : `${decision}: ${command}`;
  });
});

test("a program given as a list of arguments follows the same bans", async () => {
  await fuzz(200, random => {
    const argv = [random.pick([PROGRAM, `/opt/bin/${PROGRAM}`, `./${PROGRAM}`]), ...random.some(["a b", "'", '"', "$(x)", ";", "\n", "*"], 4)];
    const decision = permissionDecision({ allow: ["Bash(*)"], ask: [], deny: [`Bash(${PROGRAM}:*)`] }, call(random.pick(["process_run", "process_spawn"]), { argv }), "/tmp", {});
    return decision === "deny" ? undefined : `${decision}: ${JSON.stringify(argv)}`;
  });
});

test("adding permissions never weakens a ban and harmless commands stay free", async () => {
  const strength = { deny: 3, ask: 2, none: 1, allow: 0 } as const;
  await fuzz(400, random => {
    const command = `${random.pick(["echo", "git", "ls", PROGRAM])} ${random.text("ab -/.", 1, 12)}`, rules = noise(random), target = call("bash", { command });
    const before = permissionDecision(rules, target, "/tmp", {});
    const more = permissionDecision({ ...rules, deny: [...rules.deny, "Bash(git *)"] }, target, "/tmp", {}), looser = permissionDecision({ ...rules, allow: [...rules.allow, "Bash(*)"] }, target, "/tmp", {});
    if (strength[more] < strength[before]) return `un divieto in piu' indebolisce ${before} in ${more}: ${command}`;
    if (before === "deny" && looser !== "deny" || before === "ask" && looser === "allow") return `un permesso in piu' cambia ${before} in ${looser}: ${command}`;
    return undefined;
  });
  for (const command of ["git status", "npm test", "ls -la", "grep -rn testo src", "node script.js", "python3 prova.py", "cat README.md"]) assert.equal(permissionDecision({ allow: [], ask: [], deny: [`Bash(${PROGRAM} *)`] }, call("bash", { command }), "/tmp", {}), "none", command);
});
