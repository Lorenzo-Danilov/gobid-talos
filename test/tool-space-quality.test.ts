import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import { DEFAULT_COORDS, composeToolSpace } from "../src/core/tool-space-defaults.js";
import { EMPTY_TOOL_SPACE, radar } from "../src/core/tool-space.js";
import { rerankByText, rerankPool } from "../src/core/tool-space-text.js";
import { catalogFacts } from "../src/tools/tool-space-query.js";
import { TOOL_SPACE_CASES } from "./fixtures/tool-space-cases.js";

const LIMIT = 10;
const MAX_ANGLE = 60;

const cwd = mkdtempSync(join(tmpdir(), "talos-tool-space-quality-"));
const harness = await bootstrap({ cwd, env: {
  HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_WORKSPACE_SESSIONS: "0",
  TALOS_DEFAULT_TRUST: "deny", TALOS_MODELS_DEV: "0", TALOS_COMPUTER_USE: "0", TALOS_AUTO_TITLE: "0",
} });
after(() => { harness.dispose(); rmSync(cwd, { recursive: true, force: true }); });

const facts = catalogFacts({ cwd, tools: harness.tools, signal: new AbortController().signal, confirm: async () => true }) ?? [];
const descriptions = new Map(facts.map((fact) => [fact.name, fact.description ?? ""]));
const describe = (tool: string) => descriptions.get(tool) ?? tool.replace(/_/g, " ");
const { space } = composeToolSpace(EMPTY_TOOL_SPACE, Object.keys(DEFAULT_COORDS).map((name) => ({ name })));

interface Score { readonly top1: number; readonly top3: number; readonly misses: readonly string[] }

function measure(withText: boolean): Score {
  let top1 = 0, top3 = 0;
  const misses: string[] = [];
  for (const item of TOOL_SPACE_CASES) {
    const pool = radar(space, item.query, { maxAngle: MAX_ANGLE, limit: withText ? rerankPool(LIMIT) : LIMIT });
    const ranked = (withText ? rerankByText(pool, describe, item.text, LIMIT) : pool).map((hit) => hit.tool);
    const rank = ranked.indexOf(item.expect) + 1;
    if (rank === 1) top1++;
    if (rank >= 1 && rank <= 3) top3++;
    else misses.push(`${item.expect}: posto ${rank || "oltre " + LIMIT}, primi ${ranked.slice(0, 3).join(", ")}`);
  }
  return { top1, top3, misses };
}

test("tool-space quality: i casi puntano a strumenti con una posizione predefinita", () => {
  assert.ok(TOOL_SPACE_CASES.length >= 25);
  const unknown = TOOL_SPACE_CASES.filter((item) => !(item.expect in DEFAULT_COORDS)).map((item) => item.expect);
  assert.deepEqual(unknown, []);
});

const ALIASES: readonly (readonly string[])[] = [["computer_screenshot", "computer_snapshot"]];

test("tool-space quality: due strumenti diversi non condividono la stessa posizione", () => {
  const groups = new Map<string, string[]>();
  for (const [tool, coords] of Object.entries(DEFAULT_COORDS)) {
    const key = JSON.stringify(Object.entries(coords).sort(([a], [b]) => a.localeCompare(b)));
    groups.set(key, [...(groups.get(key) ?? []), tool]);
  }
  const shared = [...groups.values()].filter((group) => group.length > 1).map((group) => [...group].sort());
  assert.deepEqual(shared, ALIASES.map((group) => [...group].sort()));
});

test("tool-space quality: con il solo angolo la zona giusta e' sempre fra i primi 3", () => {
  const score = measure(false);
  assert.ok(score.top1 >= 22, `primo posto ${score.top1}/${TOOL_SPACE_CASES.length}`);
  assert.equal(score.top3, TOOL_SPACE_CASES.length, score.misses.join(" | "));
});

test("tool-space quality: con il testo lo strumento giusto sale e resta sempre fra i primi 3", () => {
  const angle = measure(false), text = measure(true);
  assert.ok(text.top1 >= 27, `primo posto ${text.top1}/${TOOL_SPACE_CASES.length}`);
  assert.equal(text.top3, TOOL_SPACE_CASES.length, text.misses.join(" | "));
  assert.ok(text.top1 > angle.top1, "il testo deve migliorare il primo posto");
});
