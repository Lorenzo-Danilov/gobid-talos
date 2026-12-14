import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { sessionScratchpad, sessionTempDir, sweepSessionTemp, talosTempRoot, withSessionTempRoot } from "../src/core/session-temp.js";
import { safePath } from "../src/tools/builtin.js";
import { environmentBlock } from "../src/core/environment-block.js";

const DAY = 86_400_000;

function setup() {
  const base = mkdtempSync(join(tmpdir(), "talos-temp-test-"));
  const env = { TALOS_TMPDIR: join(base, "tmp"), TALOS_HOME: join(base, "home"), TALOS_CONFIG_DIR: join(base, "home"), TALOS_NO_GLOBAL_CONFIG: "1", TALOS_RETENTION_DAYS: "30" };
  const project = "repo-0123456789abcdef01234567";
  const sessions = join(base, "home", "projects", project, "sessions");
  mkdirSync(sessions, { recursive: true });
  return { base, env, project, sessions };
}

function age(path: string, ms: number): void {
  const at = new Date(Date.now() - ms);
  utimesSync(path, at, at);
}

test("la scratchpad sta in talos-<uid>/<progetto>/<sessione> con permessi 0700 e finisce nel prompt", () => {
  const { env, sessions, project } = setup();
  const pad = sessionScratchpad(env, sessions, "s-uno")!;
  assert.equal(pad, join(talosTempRoot(env), project, "s-uno", "scratchpad"));
  assert.ok(existsSync(pad));
  if (process.platform !== "win32") assert.equal(statSync(pad).mode & 0o777, 0o700);
  assert.equal(sessionTempDir(env, sessions, "../fuori"), null);
  assert.match(environmentBlock({ cwd: "/repo", localShell: "bash", scratchpad: pad }), /Scratchpad: .*s-uno\/scratchpad[^]*instead of \/tmp/);
});

test("la pulizia toglie le cartelle di conversazioni sparite o scadute, tiene le recenti e non segue i link", () => {
  const { base, env, sessions, project } = setup();
  const root = talosTempRoot(env);
  const make = (id: string, transcript: boolean, ms: number): string => {
    const pad = sessionScratchpad(env, sessions, id)!;
    writeFileSync(join(pad, "nota.txt"), "x");
    if (transcript) { writeFileSync(join(sessions, `${id}.jsonl`), "{}\n"); age(join(sessions, `${id}.jsonl`), ms); }
    for (const path of [join(pad, "nota.txt"), pad, join(root, project, id)]) age(path, ms);
    return join(root, project, id);
  };
  const recent = make("s-recente", true, DAY / 2);
  const expired = make("s-scaduta", true, 40 * DAY);
  const orphan = make("s-orfana", false, 2 * DAY);
  const fresh = make("s-appena-creata", false, 60_000);
  const outside = join(base, "fuori"); mkdirSync(outside); writeFileSync(join(outside, "importante.txt"), "non toccare");
  symlinkSync(outside, join(root, project, "s-link"));

  const preview = sweepSessionTemp(env, { dryRun: true, cwd: base });
  assert.equal(preview.removed, 2);
  assert.ok(existsSync(expired) && existsSync(orphan), "l'anteprima non cancella nulla");

  const report = sweepSessionTemp(env, { cwd: base });
  assert.equal(report.removed, 2);
  assert.ok(!existsSync(expired) && !existsSync(orphan));
  assert.ok(existsSync(recent) && existsSync(fresh));
  assert.ok(existsSync(join(outside, "importante.txt")), "il link non viene seguito");
});

test("le radici confinate dall'host includono la cartella temporanea della sessione, scratchpad e immagini", async () => {
  const { env, sessions } = setup();
  const pad = sessionScratchpad(env, sessions, "s-host")!;
  const roots = withSessionTempRoot(["/repo"], pad)!;
  assert.deepEqual(roots, ["/repo", dirname(pad)]);
  assert.equal(withSessionTempRoot(undefined, pad), undefined);
  assert.deepEqual(withSessionTempRoot(["/repo"], null), ["/repo"]);
  assert.deepEqual(withSessionTempRoot(roots, pad), roots);
  const target = join(pad, "prova.py");
  assert.equal(await safePath("/repo", target, roots, undefined, "write"), target);
  assert.equal(await safePath("/repo", join(dirname(pad), "images", "a.png"), roots), join(dirname(pad), "images", "a.png"));
  await assert.rejects(safePath("/repo", target, ["/repo"], undefined, "write"), /fuori dalle radici consentite/);
});
