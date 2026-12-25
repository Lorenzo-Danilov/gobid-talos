import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { auditConfigFiles } from "../src/core/config-file-audit.js";
import { runConfigDoctor } from "../src/core/config-doctor.js";
import { runDoctor, doctorExitCode } from "../src/core/doctor.js";
import { CommandWorkflowStore } from "../src/core/command-workflows.js";

function fixture(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(join(tmpdir(), "talos-audit-")), cwd = join(root, "progetto");
  mkdirSync(cwd);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { HOME: root, USERPROFILE: root, TALOS_CONFIG_DIR: join(root, "config"), TALOS_NO_GLOBAL_CONFIG: "0" } as NodeJS.ProcessEnv;
  const put = (path: string, text: string): void => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  const audit = (trusted = true) => auditConfigFiles({ cwd, env, trusted }).map((file) => [file.kind, relative(root, file.path), file.reason]);
  return { root, cwd, env, put, audit };
}

test("elenca skill, agenti, comandi, workflow e hook rotti con il motivo", (t) => {
  const { root, cwd, env, put, audit } = fixture(t);
  put(".talos/skills/buona/SKILL.md", "---\nname: buona\ndescription: Va bene\n---\ncorpo");
  put(".talos/skills/README.md", "# Le mie skill");
  put(".talos/skills/muta/SKILL.md", "---\nname: muta\n---\ncorpo");
  put(".talos/skills/aperta/SKILL.md", "---\nname: aperta\ndescription: x\ncorpo");
  put(".talos/skills/yaml/SKILL.md", "---\nname: yaml\nname: due\ndescription: x\n---\n");
  put(".talos/skills/nome/skill.md", "---\ndescription: x\n---\n");
  symlinkSync(join(root, "assente"), join(root, ".talos/skills/persa.md"));
  put("progetto/.talos/skills/Nome Lungo/SKILL.md", "---\nname: Nome Lungo\ndescription: x\n---\n");
  put(".claude/agents/buono.md", "---\nname: buono\ndescription: ok\n---\nfai");
  put(".claude/agents/README.md", "appunti");
  put(".claude/agents/senza.md", "Sei un agente");
  put(".claude/agents/turni.md", "---\nname: turni\nmaxTurns: tanti\n---\n");
  put("config/agents/enorme.md", "---\nname: enorme\n---\n" + "x".repeat(64_001));
  put("progetto/.talos/agents/nome.md", "---\nname: nome con spazi\n---\n");
  put(".talos/prompts/ok.md", "Fai questo");
  put(".talos/prompts/vuoto.md", "---\ndescription: x\n---\n\n");
  put("config/workflows/rotto.js", "return 1");
  const commands = new CommandWorkflowStore(cwd, env);
  mkdirSync(commands.directory, { recursive: true });
  writeFileSync(join(commands.directory, "storto.json"), "{");
  put("config/hooks.json", JSON.stringify({ hooks: { bene: { event: "PreToolUse", command: "true" }, male: { event: "Inesistente", command: "true" } } }));
  const found = audit(), of = (kind: string) => found.filter((item) => item[0] === kind).map((item) => item[1] + " | " + item[2]);
  assert.deepEqual(of("skill"), [
    ".talos/skills/aperta/SKILL.md | l'intestazione tra --- non è chiusa",
    ".talos/skills/muta/SKILL.md | manca la description",
    ".talos/skills/nome/skill.md | il file deve chiamarsi SKILL.md",
    of("skill")[3]!,
    ".talos/skills/yaml/SKILL.md | Campo duplicato: name",
    "progetto/.talos/skills/Nome Lungo/SKILL.md | il nome Nome Lungo non è valido: viene usato quello del file",
  ]);
  assert.match(of("skill")[3]!, /persa\.md \| non si può leggere: ENOENT/);
  assert.deepEqual(of("agent"), [
    ".claude/agents/senza.md | manca l'intestazione tra ---",
    ".claude/agents/turni.md | Campo agente non valido: maxTurns",
    "config/agents/enorme.md | supera 64 KB",
    "progetto/.talos/agents/nome.md | il nome dell'agente non è valido",
  ]);
  assert.deepEqual(of("command"), [".talos/prompts/vuoto.md | è vuoto"]);
  assert.match(of("workflow").join("\n"), /storto\.json \| [\s\S]*config\/workflows\/rotto\.js \| Workflow: export const meta/);
  assert.equal(of("hook").length, 1);
  assert.match(of("hook")[0]!, /config\/hooks\.json \| male: /);
  assert.equal(audit(false).some((item) => item[1]!.startsWith("progetto/.talos/skills")), false, "le skill di un progetto non approvato non si caricano");
});

test("una configurazione sana o assente non segnala niente", (t) => {
  assert.deepEqual(fixture(t).audit(), []);
});

test("/doctor e talos doctor mostrano percorso e motivo senza cambiare il codice d'uscita", (t) => {
  const { root, cwd, env, put } = fixture(t);
  put(".talos/skills/muta/SKILL.md", "---\nname: muta\n---\ncorpo");
  put("config/hooks.json", "{");
  const brokenFiles = auditConfigFiles({ cwd, env, trusted: true });
  const findings = runConfigDoctor({ cwd, model: "m", providerConfigured: true, hookErrors: [{ scope: "user", error: "doppione" }], hookCount: 0, skills: [], instructionFiles: [], brokenFiles });
  assert.deepEqual(findings.filter((item) => item.area === "skill").map((item) => [item.level, item.message]), [["warn", join(root, ".talos/skills/muta/SKILL.md") + ": manca la description"]]);
  assert.equal(findings.filter((item) => item.area === "hook").length, 1);
  assert.doesNotMatch(findings.find((item) => item.area === "hook")!.message, /doppione/);
  const report = runDoctor({ cwd, env: { ...env, ANTHROPIC_API_KEY: ["chiave", "finta"].join("-") } });
  const check = report.checks.find((item) => item.id === "files")!;
  assert.equal(check.status, "warn");
  assert.match(check.detail, /muta\/SKILL\.md: manca la description/);
  assert.equal(doctorExitCode({ ...report, status: "warn" }), 0);
});
