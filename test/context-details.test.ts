import { test } from "node:test";
import assert from "node:assert/strict";
import { contextDetailOptions, type ContextDetailsState } from "../src/tui/context-details.js";
import { renderSelector, filterOptions } from "../src/tui/selector.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { makeTheme } from "../src/tui/branding.js";
import { DEFAULT_UI } from "../src/core/config.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";

const state: ContextDetailsState = {
  model: "provider/model", profile: "classic", frame: null,
  reading: { tokens: 4927, window: 1_000_000, archived: [{ tokens: 9000, at: 0 }], nodes: 25, workingTarget: 872000, checkpointAt: 784800 },
  settings: { window: 1_000_000, windowOverride: false, usable: 872000, enabled: true,
    requested: 0, autoCompactAt: 784800, checkpointAt: 784800, clamped: false },
};

test("technical context separates estimated usage, archive, budget and compaction thresholds", () => {
  const previous = getLanguage(); setLanguage("it");
  try {
    const rows = contextDetailOptions(state), find = (key: string) => rows.find(row => row.key === key)!;
    assert.equal(find("active").detail, `~${(4927).toLocaleString("it")} token`); assert.equal(find("occupancy").detail, "0,5%");
    assert.equal(find("archive").detail, `~${(9000).toLocaleString("it")} token`); assert.equal(find("budget").detail, "~872.000 token");
    assert.equal(find("threshold").detail, "~784.800 token"); assert.match(find("archive").hint!, /non occupa/);
    assert.match(find("budget").hint!, /Non è un limite/); assert.equal(find("epoch").detail, "Nessuno");
    assert.ok(rows.every(row => row.group && row.hint && row.detail));
    assert.equal(new Set(rows.map(row => row.key)).size, rows.length);
    assert.ok(filterOptions(rows, "compattazione").length >= 2);
    const off = contextDetailOptions({ ...state, settings: { ...state.settings, enabled: false, autoCompactAt: null, checkpointAt: null } });
    assert.equal(off.find(row => row.key === "threshold")?.detail, "Disattivata");
  } finally { setLanguage(previous); }
});

test("context frame fields retain full objectives, pins and routing without raw diagnostic prefixes", () => {
  const rows = contextDetailOptions({ ...state, frame: {
    version: 1, owner: "session", projectKey: "project", epoch: 23, turn: 25, selection: "classic", activeMode: "classic",
    mission: "mission", leases: [{ id: "pin1", term: "src/example.ts", source: "pinned", expiresAfterTurn: null, weight: 1, createdTurn: 1 }],
    createdAt: 0, updatedAt: 0, reset: false,
    contract: { epoch: 23, objective: "Un obiettivo completo con precisazioni", revisions: [], constraints: ["Keep state"], successCriteria: ["Build passes"], updatedAt: 0 },
    receipt: null,
  } });
  assert.equal(rows.find(row => row.key === "mission")?.detail, "Un obiettivo completo con precisazioni");
  assert.match(rows.find(row => row.key === "pins")!.detail, /src\/example.ts/);
  assert.match(rows.find(row => row.key === "contract")!.hint!, /Keep state\nBuild passes/);
  assert.equal(rows.find(row => row.key === "epoch")?.detail, "23");
});

test("technical context uses the shared full-height striped panel with aligned values and separate footer", () => {
  const theme = makeTheme(DEFAULT_UI, GOBIDGROUP_DARK);
  const options = contextDetailOptions(state);
  for (const columns of [24, 48, 100, 180]) for (const rows of [16, 24, 40]) {
    const lines = renderSelector({ title: "/context · Dettagli tecnici", options, index: 0, pageSize: rows - 8,
      columns, rows, theme, commandList: true, striped: true, coloredRows: true, accentRows: true, labelRatio: .3 });
    assert.equal(lines.length, rows - 1);
    assert.ok(lines.every(line => terminalWidth(line) < columns));
    assert.match(plainText(lines[0]!), /context/);
    if (columns >= 100) assert.match(plainText(lines.at(-1)!), /Esc/);
    assert.doesNotMatch(plainText(lines.join("\n")), /context close|context fabric · epoch/);
    assert.ok(lines.slice(4, -3).some(line => /\x1b\[48;2;/.test(line)));
  }
});
