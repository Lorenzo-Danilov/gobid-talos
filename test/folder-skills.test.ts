import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { Session } from "../src/core/session.js";
import { askInheritedSkills } from "../src/core/inherited-skills.js";
import { projectAlreadyTrusted, readTrustStore, resourcesRequiringTrust, writeTrustDecision } from "../src/core/trust.js";
import { FolderSkills } from "../src/skills/folder-skills.js";
import { discoverSkills } from "../src/skills/skills.js";
import { builtinTools } from "../src/tools/builtin.js";
import { ToolRegistry } from "../src/tools/registry.js";

function monorepo(t: TestContext) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "talos-folder-skills-"))), root = join(base, "repo"), app = join(root, "packages/app");
  t.after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(join(app, "src"), { recursive: true }); mkdirSync(join(root, ".git"));
  writeFileSync(join(app, "src/a.ts"), "export {};\n");
  const skill = (folder: string, name: string, extra = "") => { mkdirSync(join(folder, name), { recursive: true }); writeFileSync(join(folder, name, "SKILL.md"), `---\nname: ${name}\ndescription: About ${name}\n${extra}---\nBODY of ${name}\n`); };
  const env = { ...process.env, HOME: join(base, "home"), TALOS_CONFIG_DIR: join(base, "config"), TALOS_SESSION_DIR: join(base, "sessions"), TALOS_DEFAULT_TRUST: "", TALOS_NO_SKILLS: "", TALOS_SAFE_MODE: "" } as NodeJS.ProcessEnv;
  return { base, root, app, skill, env };
}

test("opening a subfolder finds the skills of its repository, after trust, and the nearest one wins", t => {
  const f = monorepo(t);
  f.skill(join(f.root, ".agents/skills"), "shared"); f.skill(join(f.root, ".talos/skills"), "release"); f.skill(join(f.app, ".talos/skills"), "release"); f.skill(join(f.base, ".talos/skills"), "outside");
  writeTrustDecision(f.env, f.root, "trust");
  const found = discoverSkills(f.app, { env: f.env, projectTrusted: true });
  assert.deepEqual(found.map(skill => skill.name).sort(), ["release", "shared"]);
  assert.equal(found.find(skill => skill.name === "release")!.path, join(f.app, ".talos/skills/release/SKILL.md"));
  assert.deepEqual(discoverSkills(f.app, { env: f.env, projectTrusted: false }), []);
});

test("skills of a subfolder are listed only after working there, and stay inside the project", t => {
  const f = monorepo(t), skills = new FolderSkills(f.root, f.env);
  f.skill(join(f.app, ".talos/skills"), "app-deploy"); f.skill(join(f.app, ".talos/skills"), "by-hand", "disable-model-invocation: true\n");
  f.skill(join(f.base, "elsewhere"), "foreign"); mkdirSync(join(f.root, "linked/.talos"), { recursive: true }); symlinkSync(join(f.base, "elsewhere"), join(f.root, "linked/.talos/skills"));
  skills.touch("readme.md"); assert.deepEqual(skills.active(), []);
  skills.touch("linked/x.ts"); skills.touch("../elsewhere/x.ts"); assert.deepEqual(skills.active(), []);
  skills.touch("packages/app/src/a.ts");
  assert.match(skills.active()[0]!, /name="app-deploy" folder="packages\/app" file="packages\/app\/\.talos\/skills\/app-deploy\/SKILL\.md">About app-deploy/);
  assert.doesNotMatch(skills.active()[0]!, /by-hand|foreign|BODY/);
  const off = new FolderSkills(f.root, { ...f.env, TALOS_SAFE_MODE: "1" }); off.touch("packages/app/src/a.ts"); assert.deepEqual(off.active(), []);
});

test("the model sees the folder's skills after reading a file there, only in a trusted project", async t => {
  const f = monorepo(t);
  f.skill(join(f.app, ".agents/skills"), "app-deploy");
  const seen = async (projectTrusted: boolean): Promise<string> => {
    const config = buildConfig({ cwd: f.root, env: f.env }), tools = new ToolRegistry(), contexts: string[] = [];
    tools.register(builtinTools.find(tool => tool.name === "read_file")!);
    const provider = { id: "fixture", models: [], complete: async (request: { turnContext?: string }) => {
      contexts.push(request.turnContext ?? "");
      return contexts.length === 1 ? { text: "", stopReason: "tool_use" as const, toolCalls: [{ type: "tool_call" as const, id: "r", name: "read_file", input: { path: "packages/app/src/a.ts" } }] } : { text: "Done", stopReason: "end" as const, toolCalls: [] };
    } };
    await runTurn({ provider, config, session: Session.create(config.sessionDir), tools, env: f.env, projectTrusted, confirm: async () => true }, "Read it", () => {}, new AbortController().signal);
    assert.doesNotMatch(contexts[0]!, /app-deploy/);
    return contexts.at(-1)!;
  };
  assert.match(await seen(true), /app-deploy/); assert.doesNotMatch(await seen(false), /app-deploy/);
});

test("trusting a subfolder never loads the skills above it without their own approval", async t => {
  const f = monorepo(t), names = () => discoverSkills(f.app, { env: f.env, projectTrusted: true }).map(skill => skill.name).sort();
  f.skill(join(f.root, ".agents/skills"), "shared"); f.skill(join(f.app, ".talos/skills"), "own");
  writeTrustDecision(f.env, f.app, "trust");
  assert.deepEqual(names(), ["own"]);
  const asked: (readonly string[])[] = [];
  await askInheritedSkills(f.app, f.env); assert.deepEqual(names(), ["own"]);
  await askInheritedSkills(f.app, f.env, async resources => { asked.push(resources); return true; });
  await askInheritedSkills(f.app, f.env, async resources => { asked.push(resources); return false; });
  assert.deepEqual(asked, [["../../.agents/skills"]]); assert.deepEqual(names(), ["own", "shared"]);
  assert.equal(readTrustStore(f.env)[f.root], undefined);
});

test("a refused repository keeps its skills out of a trusted subfolder", async t => {
  const f = monorepo(t);
  f.skill(join(f.root, ".agents/skills"), "shared"); f.skill(join(f.app, ".talos/skills"), "own");
  writeTrustDecision(f.env, f.root, "deny"); writeTrustDecision(f.env, f.app, "trust");
  await askInheritedSkills(f.app, f.env, async () => { throw new Error("not asked"); });
  assert.deepEqual(discoverSkills(f.app, { env: f.env, projectTrusted: true }).map(skill => skill.name), ["own"]);
});

test("skills above a plain subfolder do not change whether that subfolder is trusted", t => {
  const f = monorepo(t);
  f.skill(join(f.root, ".agents/skills"), "shared");
  assert.deepEqual(resourcesRequiringTrust(join(f.root, "packages")), []);
  assert.equal(projectAlreadyTrusted(join(f.root, "packages"), f.env), true);
});
