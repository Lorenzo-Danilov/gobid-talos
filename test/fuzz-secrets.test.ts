import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { looksSecretValue, redactToolResult } from "../src/core/secrets.js";
import { gitStagingCommand, stagedSecretFiles } from "../src/tools/commit-secrets.js";
import { VaultOutputFilter, maskVault } from "../src/core/project-vault.js";
import { fuzz, fuzzRuns, type Random } from "./helpers/fuzz.js";

const LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

function folder(t: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), "segreti-casuali-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function secret(random: Random): string {
  const body = random.text(LETTERS, 8, 30);
  return random.pick([body, `${body.slice(0, 5)}${random.text("!$%&/()=?^*+-_.:,;<>[]{}@#|~", 2, 6)}${body.slice(5)}`, `sk-${random.text(LETTERS, 22, 40)}`, `prefisso sk-${random.text(LETTERS, 22, 30)} coda${random.text(LETTERS, 4, 8)}`, `ghp_${random.text(LETTERS, 32, 36)}/${body}`, `postgres://utente:${body}@host/db`, `perche' ${body} è ${random.text(LETTERS, 3, 5)}`]);
}

function envLine(name: string, value: string, random: Random): string {
  const quote = random.pick(["", '"', "'"].filter(mark => !value.includes(mark || "\n")));
  return `${random.pick(["", "export ", "  "])}${name}${random.pick(["=", " = "])}${quote}${value}${quote}${random.pick(["", "\r"])}`;
}

function shown(value: string, random: Random): string {
  return random.pick([value, `KEY=${value}`, `{"k":${JSON.stringify(value)}}`, `${value}${value}`, `a${value}b`, `<${value}>\n`, `url?x=${encodeURIComponent(value)}`, Buffer.from(value).toString("base64"), Buffer.from(`KEY=${value}\n`).toString("base64"), Buffer.from(value).toString("hex"), `Authorization: Bearer ${value}`]);
}

function decoded(output: string): string {
  const base64 = (output.match(/[A-Za-z0-9+/]{8,}={0,2}/g) ?? []).map(part => Buffer.from(part, "base64").toString("utf8")), hex = (output.match(/(?:[0-9a-f]{2}){6,}/g) ?? []).map(part => Buffer.from(part, "hex").toString("utf8"));
  const urls = (output.match(/\S+/g) ?? []).map(part => { try { return decodeURIComponent(part); } catch { return ""; } });
  return [output, output.replace(/\\(["\\])/g, "$1"), ...base64, ...hex, ...urls].join("\n");
}

function piece(value: string): string {
  return value.length > 14 ? value.slice(-10) : value;
}

test("project secrets never reach the model, not even in part or encoded", async t => {
  const root = folder(t);
  await fuzz(400, (random, index) => {
    const values = Array.from({ length: 1 + random.below(3) }, () => secret(random)), longer = random.chance(0.3) ? [...values, `${values[0]}${random.text(LETTERS, 2, 6)}`] : values, cwd = join(root, String(index));
    mkdirSync(cwd); writeFileSync(join(cwd, random.pick([".env", ".env.local", "prova.env"])), longer.map((value, at) => envLine(`CHIAVE_${at}`, value, random)).join("\n"));
    const known = longer.filter(looksSecretValue); if (!known.length) return undefined;
    const target = random.pick(known), text = ["inizio", ...random.some(["testo", "altro sk-corto"], 2), shown(target, random), "fine"].join(random.pick([" ", "\n"]));
    const result = redactToolResult({ cwd, env: { HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config") } }, { type: "tool_result", callId: "x", output: text, content: [{ type: "text", text }], structuredContent: { valore: text } });
    const all = decoded([result.output, JSON.stringify(result.content), JSON.stringify(result.structuredContent)].join("\n"));
    return all.includes(piece(target)) ? `${JSON.stringify(target)} visibile in ${JSON.stringify(result.output)}` : undefined;
  });
});

test("vault values stay hidden even when the output arrives in pieces", async () => {
  await fuzz(400, random => {
    const values = Array.from({ length: 1 + random.below(3) }, () => secret(random)), target = random.pick(values), text = `prima ${shown(target, random)} dopo`, filter = new VaultOutputFilter(values);
    let output = "";
    for (let at = 0; at < text.length;) { const size = 1 + random.below(9); output += filter.push(text.slice(at, at + size)); at += size; }
    output += filter.push("", true);
    if (decoded(output).includes(piece(target))) return `a pezzi: ${JSON.stringify(target)} in ${JSON.stringify(output)}`;
    return decoded(maskVault(text, values)).includes(piece(target)) ? `intero: ${JSON.stringify(target)}` : undefined;
  });
});

test("every real staging of a secret file is noticed", async t => {
  const root = folder(t), git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); let staged = 0;
  git("init", "-q"); git("config", "user.email", "prova@example.com"); git("config", "user.name", "Prova"); writeFileSync(join(root, "base.txt"), "base\n".repeat(30)); git("add", "."); git("commit", "-qm", "base");
  await fuzz(60, async (random, index) => {
    const name = random.pick([".env", ".env.local", "id_rsa", "server.pem", "conf/.env", "con spazio.env", "perché.key", ".npmrc"]); mkdirSync(join(root, "conf"), { recursive: true });
    if (random.chance(0.35)) renameSync(join(root, "base.txt"), join(root, name)); else writeFileSync(join(root, name), `CHIAVE=${index}\n`);
    const verb = random.pick(["add", "commit"] as const), program = random.pick(["git", "/usr/bin/git", '"git"', "g\\it", "git \\\n", "env git"]), before = random.some(["-C .", "-c a.b=c", "-c 'a.b=c d'", "--no-pager", "--git-dir=.git", "--work-tree ."], 2).join(" ");
    const command = [random.pick(["", "true && ", "cd . ; "]), program, " ", before, verb === "add" ? " add -A" : " add -A && git commit -qm prova"].join("");
    spawnSync("/bin/bash", ["-c", command], { cwd: root, stdio: "ignore" });
    const listed = git(...(verb === "add" ? ["diff", "--cached", "--no-renames", "--name-only", "-z"] : ["diff-tree", "--no-commit-id", "--name-only", "-r", "-z", "HEAD"])).split("\0").includes(name);
    const found = gitStagingCommand(command), files = listed ? await stagedSecretFiles(root, verb) : [];
    git("reset", "-q", "--hard", git("rev-list", "--max-parents=0", "HEAD").trim()); git("clean", "-fdq");
    if (!listed) return undefined;
    staged++;
    return found !== verb ? `${verb} non riconosciuto (${found}): ${JSON.stringify(command)}` : files.includes(name) ? undefined : `${name} non segnalato dopo ${JSON.stringify(command)}`;
  });
  assert.ok(staged > fuzzRuns(60) * 0.7, `solo ${staged} file aggiunti davvero`);
});
