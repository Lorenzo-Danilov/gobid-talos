import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeVisionPersistence } from "./schema-adapter.js";
import { GobidGroupVisionStore } from "../../../src/gobidgroup/vision.js";
import type { VisionDraft } from "./types.js";

test("schema-adapter: usa GobidGroupVisionStore canonico open/get/set", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vision-adapter-"));
  const persistence = await makeVisionPersistence({ sessionDir: dir, sessionId: "s1", draftDir: join(dir, "drafts") });
  const draft: VisionDraft = {
    taskId: "T1",
    title: "Memory OS",
    finalGoal: "Talos ricorda piano, vision e note insieme",
    value: "continuita' tra sessioni",
    features: [{ id: "f1", title: "Recall cross-domain", priority: 1 }],
    assets: [],
  };

  const saved = await persistence.save(draft);
  assert.equal(saved.ok, true);
  assert.equal(GobidGroupVisionStore.open(dir, "s1").get("T1")?.goal, draft.finalGoal);

  const loaded = await persistence.load("T1");
  assert.equal(loaded?.taskId, "T1");
  assert.equal(loaded?.finalGoal, draft.finalGoal);
  assert.equal(loaded?.features[0]?.title, "Recall cross-domain");
});
