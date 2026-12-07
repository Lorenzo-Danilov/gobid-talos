import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runTurn } from "../src/core/agent.js";
import { buildConfig } from "../src/core/config.js";
import { AGENT_GUIDANCE, delegationGuidance, TEAM_DELEGATION_GUIDANCE } from "../src/core/delegation-guidance.js";
import { Session } from "../src/core/session.js";
import type { CompletionRequest, Provider, Tool } from "../src/core/types.js";
import { ToolRegistry } from "../src/tools/registry.js";

const fake = (name: string): Tool => ({ name, description: name, schema: { type: "object" }, handler: async () => "ok" });
const registry = (...names: string[]) => { const tools = new ToolRegistry(); for (const name of names) tools.register(fake(name)); return tools; };

test("la guida alla delega segue gli strumenti presenti", () => {
  assert.equal(delegationGuidance(registry("read_file")), "");
  assert.equal(delegationGuidance(registry("agent")), AGENT_GUIDANCE);
  assert.equal(delegationGuidance(registry("team_engage")), TEAM_DELEGATION_GUIDANCE);
  assert.match(delegationGuidance(registry("agent", "team_engage")), /Sub agents[\s\S]*Delegation/);
  assert.match(AGENT_GUIDANCE, /subagent_type=Explore/);
});

test("il system del turno contiene la guida solo se lo strumento c'e'", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "talos-delegation-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_COMPACTION: "0" } as NodeJS.ProcessEnv;
  const config = buildConfig({ cwd, env });
  const systems: string[] = [];
  const provider: Provider = { id: "test", models: ["test"], complete: async (request: CompletionRequest) => {
    systems.push(request.system); return { text: "ok", stopReason: "end", toolCalls: [] };
  } };
  for (const tools of [registry("agent"), registry("read_file")]) {
    await runTurn({ config, session: Session.create(config.sessionDir, `d-${systems.length}`), tools, provider, env, confirm: async () => true },
      "ciao", () => {}, new AbortController().signal);
  }
  assert.match(systems[0]!, /Sub agents\n- Use the agent tool/);
  assert.doesNotMatch(systems[1]!, /Sub agents|actually call team_engage/);
});
