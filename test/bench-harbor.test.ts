import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error script JavaScript senza dichiarazioni di tipo
import { interruptedTrial, qualityRecord, summarizeJob } from "../scripts/bench-harbor.mjs";

const trial = (task: string, reward: number | null, exception?: string) => ({
  task_name: task,
  task_id: { git_commit_id: "69671fb" },
  agent_info: { name: "talos", version: "0.1.15", model_info: { name: "claude-opus-5-5" } },
  verifier_result: reward === null ? null : { rewards: { reward } },
  exception_info: exception ? { exception_type: exception } : null,
  agent_execution: { started_at: "2026-12-09T12:00:00Z", finished_at: "2026-12-09T12:05:00Z" },
});

test("summarizeJob: conta risolte, errori e tempo dell'agente", () => {
  const summary = summarizeJob([trial("a", 1), trial("b", 0), trial("c", null, "AgentTimeoutError")]);
  assert.equal(summary.total, 3);
  assert.equal(summary.solved, 1);
  assert.equal(summary.errors, 1);
  assert.equal(summary.version, "0.1.15");
  assert.deepEqual(summary.perTask.c, { reward: 0, agentSeconds: 300, error: "AgentTimeoutError" });
});

test("interruptedTrial: un'attivita' senza result.json conta come errore con il tipo dell'eccezione", () => {
  const trialRecord = interruptedTrial({ task: { path: "caffe-cifar-10", git_commit_id: "69671fb" } }, "Traceback\n  ...\nharbor.trial.errors.AgentTimeoutError: Agent execution timed out after 1200.0 seconds\n");
  const summary = summarizeJob([trial("a", 1), trialRecord]);
  assert.deepEqual(summary.perTask["caffe-cifar-10"], { reward: 0, agentSeconds: 1200, error: "AgentTimeoutError" });
  assert.equal(summary.version, "0.1.15");
  assert.equal(summary.total, 2);
});

test("qualityRecord: unisce le attivita' dei due harness in ordine", () => {
  const record = qualityRecord({ talos: [trial("b", 1), trial("a", 0)], claude: [trial("a", 1)] }, "2026-12-09T13:00:00.000Z");
  assert.deepEqual(record.tasks, ["a", "b"]);
  assert.equal(record.model, "claude-opus-5-5");
  assert.equal(record.commit, "69671fb");
  assert.equal(record.harnesses.talos.solved, 1);
  assert.equal(record.harnesses.claude.total, 1);
  assert.equal("commit" in record.harnesses.talos, false);
});
