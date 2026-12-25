import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bootstrap } from "../src/core/bootstrap.js";
import type { SessionSidebarData } from "../src/tui/session-sidebar.js";
import { liveHost, type LiveWiring } from "../src/tui/live-wiring.js";

async function terminal(data: Partial<SessionSidebarData>, viewed = "main") {
  const cwd = mkdtempSync(join(tmpdir(), "talos-live-side-"));
  const env = { ...process.env, HOME: cwd, TALOS_CONFIG_DIR: join(cwd, "config"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_DEFAULT_TRUST: "deny",
    TALOS_MODELS_DEV: "0", TALOS_WORKSPACE_SESSIONS: "0", TALOS_CTX_LEARN: "0", TALOS_AUTO_TITLE: "0" };
  const harness = await bootstrap({ cwd, env });
  const sessions = [{ id: "main", live: true, running: true, activity: "Legge un file" }, { id: "agente", actor: "Eco", live: true, running: false, activity: "" }];
  const wiring = {
    harness: () => harness, input: () => ({ viewedSession: viewed, waitingForUser: false, panelOpen: true }),
    sessions: () => ({ list: () => sessions, get: () => undefined }),
    nav: { host: () => ({ harnessFor: () => undefined, ids: () => ["main"] }) },
    model: () => "m", permissions: () => "normal", colors: () => ({ background: [0, 0, 0], foreground: [255, 255, 255] }),
    sidebar: () => ({ data: () => ({ title: "Zeron", cost: 1.5, mcp: [{ name: "docs", state: "connected" }], location: "~/p:develop",
      brand: { project: "p", permissions: "normal" }, groups: [{ slug: "g", title: "Lavoro", tasks: [{ id: "T01", title: "Uno", status: "running" }] }], ...data }) }),
  } as unknown as LiveWiring;
  return { host: liveHost(wiring), dispose: () => { harness.dispose?.(); rmSync(cwd, { recursive: true, force: true }); } };
}

test("the viewed tab's side panel is the terminal's own sidebar", async () => {
  const t = await terminal({ context: { tokens: 1200, window: 200000, percent: 1, parts: [{ key: "messages", tokens: 1200 }] } });
  try {
    const side = t.host.side!("main")!;
    assert.equal(side.title, "Zeron");
    assert.equal(side.location, "~/p:develop");
    assert.equal(side.context?.tokens, 1200);
    assert.equal(side.cost, 1.5);
    assert.deepEqual([side.running, side.activity, side.panel_open, side.waiting], [true, "Legge un file", true, false]);
    assert.deepEqual(side.groups, [{ title: "Lavoro", tasks: [{ id: "T01", title: "Uno", status: "running" }] }]);
    assert.deepEqual(side.mcp, [{ name: "docs", state: "connected" }]);
  } finally { t.dispose(); }
});

test("without a reading there is no context, and a tab not on screen does not borrow the viewed one's", async () => {
  const empty = await terminal({ context: undefined, groups: [] });
  try { assert.equal("context" in empty.host.side!("main")!, false); } finally { empty.dispose(); }
  const other = await terminal({ context: { tokens: 1200 } });
  try {
    const side = other.host.side!("agente")!;
    assert.equal(side.title, "Eco");
    assert.equal("context" in side, false);
    assert.equal(side.cost, 0);
    assert.deepEqual(side.groups, []);
    assert.equal(other.host.side!("mai-vista"), undefined);
  } finally { other.dispose(); }
});
