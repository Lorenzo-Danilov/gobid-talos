import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runKingdomWarm, collectConflicts, formatConflictList, type VassalReport } from "../src/gobidgroup/kingdom.js";
import { RoomMemory, formatRoomRecord } from "../src/gobidgroup/room-memory.js";
import { ProviderRegistry } from "../src/providers/registry.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { builtinTools, recallTool } from "../src/tools/builtin.js";
import { buildConfig } from "../src/core/config.js";
import type { Harness } from "../src/core/bootstrap.js";
import type { ModelTurn, Provider } from "../src/core/types.js";
import { addWorktree, currentBranch, runGit, vassalBranchName, worktreeDir } from "../src/gobidgroup/worktree.js";

function fakeProvider(): Provider {
  return {
    id: "fake",
    models: ["m"],
    async complete(): Promise<ModelTurn> {
      return { text: "ok castello", toolCalls: [], stopReason: "end" };
    },
  };
}

function fakeHarness(dir: string): Harness {
  const providers = new ProviderRegistry();
  providers.register(fakeProvider());
  const tools = new ToolRegistry();
  for (const t of builtinTools) tools.register(t);
  const config = buildConfig({ cwd: dir, model: "fake/m", env: { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv });
  return { providers, tools, config } as unknown as Harness;
}

test("kingdom warm: lo stop non avvia la coda restante e salta il merge finale", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-kw-stop-"));
  const controller = new AbortController();
  let starts = 0;
  const providers = new ProviderRegistry();
  providers.register({
    id: "stopper",
    models: ["m"],
    async complete(): Promise<ModelTurn> {
      starts += 1;
      controller.abort();
      return { text: "parziale", toolCalls: [], stopReason: "end" };
    },
  });
  const tools = new ToolRegistry();
  for (const tool of builtinTools) tools.register(tool);
  const config = buildConfig({
    cwd: dir,
    model: "stopper/m",
    env: { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv,
  });
  const harness = { providers, tools, config } as unknown as Harness;
  const notices: string[] = [];
  const reports = await runKingdomWarm({
    harness,
    kingdomId: "kw-stop",
    castles: Array.from({ length: 5 }, (_, index) => ({
      slug: `agent-${index + 1}`,
      goal: `task ${index + 1}`,
    })),
    signal: controller.signal,
    confirm: async () => true,
    concurrency: 1,
    worktree: false,
    onNotice: (text) => notices.push(text),
  });
  assert.equal(starts, 1);
  assert.equal(reports.length, 5);
  assert.ok(reports.every((report) => report.ok === false));
  assert.ok(notices.some((text) => /nessun merge/i.test(text)));
});

test("kingdom warm: vassalli scrivono nello store CONDIVISO con id namespaced", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-kw-"));
  const harness = fakeHarness(dir);
  const reports = await runKingdomWarm({
    harness,
    kingdomId: "kw1",
    castles: [
      { slug: "auth", goal: "Sistema il login" },
      { slug: "magazzino", goal: "Aggiungi la giacenza" },
    ],
    signal: new AbortController().signal,
    confirm: async () => true,
    concurrency: 1,
  });

  assert.equal(reports.length, 2);
  assert.ok(reports.every((r) => r.ok));
  assert.equal(reports[0]?.slug, "auth");

  const mem = RoomMemory.open(harness.config.sessionDir, "kw1");
  const ids = mem.all().filter((r) => r.level === 0).map((r) => r.room).sort();
  assert.deepEqual(ids, ["auth-R1", "magazzino-R1"]);
});

test("kingdom warm: rispetta il cap di concorrenza producendo tutti i report", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-kw-"));
  const harness = fakeHarness(dir);
  const castles = Array.from({ length: 5 }, (_, i) => ({ slug: `c${i + 1}`, goal: `obiettivo ${i + 1}` }));
  const reports = await runKingdomWarm({
    harness, kingdomId: "kw2", castles,
    signal: new AbortController().signal, confirm: async () => true, concurrency: 2,
  });
  assert.equal(reports.length, 5);
  assert.ok(reports.every((r) => r.ok && r.rooms >= 1));
});

test("team: senza Git le aree mancanti si serializzano, con spiegazione", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-kw-shared-"));
  let active = 0;
  let peak = 0;
  const providers = new ProviderRegistry();
  providers.register({
    id: "slow",
    models: ["m"],
    async complete(): Promise<ModelTurn> {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 35));
      active -= 1;
      return { text: "completato", toolCalls: [], stopReason: "end" };
    },
  });
  const tools = new ToolRegistry();
  for (const tool of builtinTools) tools.register(tool);
  const config = buildConfig({
    cwd: dir,
    model: "slow/m",
    env: { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv,
  });
  const notices: string[] = [];
  const reports = await runKingdomWarm({
    harness: { providers, tools, config } as unknown as Harness,
    kingdomId: "kw-shared-safe",
    castles: ["a", "b", "c"].map((slug) => ({ slug, goal: `task ${slug}` })),
    signal: new AbortController().signal,
    confirm: async () => true,
    concurrency: 3,
    worktree: false,
    onNotice: (text) => notices.push(text),
  });
  assert.equal(peak, 1, "senza aree non devono scrivere simultaneamente nella stessa cartella");
  assert.equal(reports.length, 3);
  assert.ok(reports.every((report) => report.ok));
  assert.ok(notices.some((text) => /serializzati/i.test(text)));
  assert.ok(notices.some((text) => /dichiara l'area/i.test(text)));
});

test("kingdom warm: un collaboratore non risulta completato se lascia task assegnati aperti", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-kw-incomplete-"));
  const harness = fakeHarness(dir) as Harness & { session: { id: string } };
  harness.session = { id: "s-incomplete" } as Harness["session"];
  GobidGroupPlanStore.open(harness.config.sessionDir, harness.session.id)
    .setCastle("design", "Design", ["Contrasto", "Responsive"]);
  const reports = await runKingdomWarm({
    harness,
    kingdomId: "kw-incomplete",
    castles: [{ slug: "design-agent", goal: "Completa design", castle: "design", tasks: ["T01", "T02"] }],
    signal: new AbortController().signal,
    confirm: async () => true,
    concurrency: 1,
    worktree: false,
  });
  assert.equal(reports[0]?.ok, false);
  assert.match(reports[0]?.error || "", /task non conclusi|Task incompleto/i);
});

test("kingdom warm: setup worktree fallito non ripiega sulla working dir condivisa", { timeout: 20_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-kw-setup-"));
  const kingdomId = `kw-setup-${Date.now().toString(36)}`;
  const slug = "auth";
  const branch = vassalBranchName(kingdomId, slug);
  const wtDir = worktreeDir(kingdomId, slug);
  rmSync(wtDir, { recursive: true, force: true });

  try {
    assert.equal((await runGit(dir, ["init"])).code, 0);
    await runGit(dir, ["config", "user.email", "t@t.dev"]);
    await runGit(dir, ["config", "user.name", "Test"]);
    await runGit(dir, ["config", "commit.gpgsign", "false"]);
    writeFileSync(join(dir, "base.txt"), "base\n");
    await runGit(dir, ["add", "-A"]);
    assert.equal((await runGit(dir, ["commit", "-m", "init"])).code, 0);
    const base = await currentBranch(dir);
    assert.ok(base);

    assert.equal((await addWorktree(dir, wtDir, branch, base!)).code, 0);
    writeFileSync(join(wtDir, "recupero.txt"), "non cancellare\n");

    const reports = await runKingdomWarm({
      harness: fakeHarness(dir),
      kingdomId,
      castles: [{ slug, goal: "Sistema il login" }],
      signal: new AbortController().signal,
      confirm: async () => true,
      worktree: true,
      concurrency: 1,
    });

    assert.equal(reports.length, 1);
    assert.equal(reports[0]?.ok, false);
    assert.equal(reports[0]?.recovery?.reason, "setup-failed");
    assert.equal(reports[0]?.worktree, wtDir);
    assert.equal(existsSync(join(wtDir, "recupero.txt")), true, "il recovery precedente deve restare intatto");
    assert.equal(existsSync(join(dir, "recupero.txt")), false, "nessun fallback deve scrivere nel repo principale");
  } finally {
    await runGit(dir, ["worktree", "remove", "--force", wtDir]);
    await runGit(dir, ["branch", "-D", branch]);
    rmSync(wtDir, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test("recall: legge lo store CONDIVISO del regno via roomStoreId (visibilità tra vassalli)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-kw-"));
  const shared = RoomMemory.open(dir, "kw3");
  shared.append(formatRoomRecord("auth-R1", [
    { role: "user", content: [{ type: "text", text: "Sistema il login con OAuth" }] },
    { role: "assistant", content: [{ type: "text", text: "OAuth implementato" }] },
  ], 1));

  const out = await recallTool.handler(
    { query: "login OAuth" },
    { cwd: dir, signal: new AbortController().signal, confirm: async () => true, sessionDir: dir, roomStoreId: "kw3", sessionId: "altro-vassallo" },
  );
  assert.match(out, /@goal\[auth-R1\]/);
  assert.match(out, /OAuth/);
});

test("collectConflicts: estrae solo i rami con merge fallito (worktree)", () => {
  const reports: VassalReport[] = [
    { slug: "ok", ok: true, summary: "", rooms: 1, branch: "talos/k/ok", merge: { ok: true, conflict: false, note: "merge ok" } },
    { slug: "boom", ok: true, summary: "", rooms: 1, branch: "talos/k/boom", merge: { ok: false, conflict: true, note: "CONFLICT in x.ts" } },
    { slug: "err", ok: true, summary: "", rooms: 1, branch: "talos/k/err", merge: { ok: false, conflict: false, note: "merge fallito" } },
    { slug: "shared", ok: true, summary: "", rooms: 1 },
  ];
  const conflicts = collectConflicts(reports);
  assert.equal(conflicts.length, 2);
  assert.deepEqual(conflicts.map((c) => c.slug), ["boom", "err"]);
  assert.equal(conflicts[0]?.conflict, true);
  assert.equal(conflicts[1]?.conflict, false);
});

test("formatConflictList: lista azionabile coi comandi git, vuota se niente", () => {
  assert.equal(formatConflictList([]), "");
  const out = formatConflictList(
    [{ slug: "boom", branch: "talos/k/boom", conflict: true, note: "CONFLICT in x.ts" }],
    "main",
  );
  assert.match(out, /STASH_DA_RISOLVERE/);
  assert.match(out, /1 ramo\/i di collaboratore da recuperare in main/);
  assert.match(out, /git merge --no-ff talos\/k\/boom/);
  assert.match(out, /CONFLITTO di merge/);
  assert.match(out, /git branch -d/);
});

test("recovery report: distingue commit, merge e cleanup con comandi azionabili", () => {
  const reports: VassalReport[] = [
    {
      slug: "commit",
      ok: false,
      summary: "",
      rooms: 0,
      branch: "talos/k/commit",
      worktree: "/tmp/wt-commit",
      merge: { ok: false, conflict: false, integrated: false, note: "commit fallito" },
      recovery: {
        reason: "commit-failed",
        worktree: "/tmp/wt-commit",
        commitRequired: true,
        mergeRequired: true,
        note: "commit fallito; lavoro conservato",
      },
    },
    {
      slug: "cleanup",
      ok: false,
      summary: "",
      rooms: 0,
      branch: "talos/k/cleanup",
      worktree: "/tmp/wt-cleanup",
      merge: { ok: true, conflict: false, integrated: true, note: "cleanup fallito" },
      recovery: {
        reason: "cleanup-failed",
        worktree: "/tmp/wt-cleanup",
        commitRequired: false,
        mergeRequired: false,
        note: "merge completato; cleanup fallito",
      },
    },
  ];

  const pending = collectConflicts(reports);
  assert.equal(pending.length, 2);
  assert.equal(pending[0]?.commitRequired, true);
  assert.equal(pending[1]?.integrated, true);

  const out = formatConflictList(pending, "main");
  assert.match(out, /git -C "\/tmp\/wt-commit" status/);
  assert.match(out, /git -C "\/tmp\/wt-commit" add -A/);
  assert.match(out, /git switch main && git merge --no-ff talos\/k\/commit/);
  assert.match(out, /git worktree remove "\/tmp\/wt-cleanup"/);
  assert.match(out, /git branch -d talos\/k\/cleanup/);
});

import { GobidGroupPlanStore } from "../src/gobidgroup/plan-store.js";

test("plan-store: piu' castelli con stanze one-hot + mark per castello", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-plan-"));
  const store = GobidGroupPlanStore.open(dir, "s1");
  store.setCastle("backend", "Backend API", ["modello dati", "endpoint CRUD", "test"]);
  store.setCastle("frontend", "UI", ["form", "lista"]);
  assert.equal(store.castles().length, 2);
  const be = store.castles().find((c) => c.slug === "backend");
  assert.equal(be?.tasks.length, 3);
  assert.equal(be?.tasks[0]?.id, "T01");
  assert.equal(be?.maskTarget, "0x0007");

  store.mark("backend", "T01", "completed");
  store.mark("frontend", "1", "running");
  const reloaded = GobidGroupPlanStore.open(dir, "s1");
  assert.equal(reloaded.castles().find((c) => c.slug === "backend")?.tasks[0]?.status, "completed");
  assert.equal(reloaded.castles().find((c) => c.slug === "frontend")?.tasks[1]?.status, "running");

  reloaded.clear();
  assert.equal(GobidGroupPlanStore.open(dir, "s1").hasAny(), false);
});

test("kingdom: i worktree si chiedono prima, e un rifiuto non avvia niente", async () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-kw-ask-"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "t@t.t"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "t"], { cwd: dir });
  writeFileSync(join(dir, "seme.txt"), "uno\n");
  execFileSync("git", ["add", "-A"], { cwd: dir });
  execFileSync("git", ["commit", "-q", "-m", "primo"], { cwd: dir });

  const asked: { action: string; detail: string }[] = [];
  const harness = fakeHarness(dir);
  const reports = await runKingdomWarm({
    harness,
    kingdomId: "kw-ask",
    castles: [{ slug: "alfa", goal: "fai alfa" }, { slug: "beta", goal: "fai beta" }],
    signal: new AbortController().signal,
    confirm: async (action, detail) => { asked.push({ action, detail }); return false; },
    worktree: true,
  });

  assert.equal(asked.length, 1);
  assert.equal(asked[0].action, "git worktree");
  assert.match(asked[0].detail, /2 worktree isolati/);
  assert.equal(reports.length, 2);
  for (const r of reports) {
    assert.equal(r.ok, false);
    assert.match(r.error || "", /non autorizzati/);
    assert.match(r.error || "", /TALOS_KINGDOM_WORKTREE=0/);
  }
  const branches = execFileSync("git", ["branch", "--list"], { cwd: dir, encoding: "utf8" });
  assert.doesNotMatch(branches, /kw-ask/);
});
