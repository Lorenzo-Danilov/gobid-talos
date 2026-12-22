import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireLockSync, withLock } from "../../../src/gobidgroup/file-lock.js";

const dir = (t: TestContext): string => {
  const root = mkdtempSync(join(tmpdir(), "adv-lock-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

test("BUG: il rilascio di un ex proprietario (lock rubato perche' stale) cancella il lock del nuovo proprietario", async t => {
  const target = join(dir(t), "risorsa.json");
  const releaseA = acquireLockSync(target, { staleMs: 60 });
  await sleep(120);
  const releaseB = acquireLockSync(target, { staleMs: 60, timeoutMs: 200 });
  releaseA();
  assert.throws(() => acquireLockSync(target, { staleMs: 60_000, timeoutMs: 100 }), /timeout/, "B tiene ancora il lock: C non deve entrare");
  releaseB();
});

test("BUG: il lock di un processo MORTO blocca per l'intero staleMs (10 s) ma il timeout e' 5 s: l'acquisizione fallisce", async t => {
  const target = join(dir(t), "risorsa.json");
  mkdirSync(target + ".lock");
  const dead = Bun.spawn(["true"]); await dead.exited;
  writeFileSync(join(target + ".lock", "owner"), `${dead.pid}:${Date.now()}`);
  const started = Date.now();
  let error: unknown;
  try { (acquireLockSync(target))(); } catch (e) { error = e; }
  assert.equal(error, undefined, `lock di processo morto non recuperato dopo ${Date.now() - started} ms: ${String(error)}`);
});

test("BUG: directory non scrivibile (EACCES) scambiata per lock occupato: errore vero perso, finto 'timeout'", t => {
  if (process.getuid?.() === 0) return t.skip("root ignora i permessi");
  const root = dir(t);
  mkdirSync(join(root, "ro"));
  chmodSync(join(root, "ro"), 0o555);
  let message = "";
  const started = Date.now();
  try { acquireLockSync(join(root, "ro", "x.json"), { timeoutMs: 600 }); } catch (e) { message = (e as Error).message; }
  finally { chmodSync(join(root, "ro"), 0o755); }
  assert.ok(message, "una cartella non scrivibile deve dare errore");
  assert.ok(!/timeout/.test(message), `errore reale mascherato da timeout dopo ${Date.now() - started} ms: ${message}`);
});

test("withLock: abort durante l'attesa rilascia tutto e non lascia lock", async t => {
  const target = join(dir(t), "risorsa.json");
  const hold = acquireLockSync(target);
  const ac = new AbortController();
  const p = withLock(target, () => "mai", { timeoutMs: 5000 }, ac.signal);
  setTimeout(() => ac.abort(), 50);
  await assert.rejects(p);
  hold();
  const again = acquireLockSync(target, { timeoutMs: 100 });
  again();
});

const WORKER = `
import { withLockSync } from ${JSON.stringify(join(import.meta.dir, "../../../src/gobidgroup/file-lock.js"))};
import { readFileSync, writeFileSync, existsSync } from "node:fs";
const [target, counter, n] = process.argv.slice(2);
for (let i = 0; i < Number(n); i++) {
  withLockSync(target, () => {
    const v = existsSync(counter) ? Number(readFileSync(counter, "utf8")) : 0;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3);
    writeFileSync(counter, String(v + 1));
  }, { staleMs: 10000, timeoutMs: 30000 });
}
`;

test("BUG: piu' processi che trovano lo STESSO lock stale lo rubano insieme: aggiornamenti persi (mutua esclusione rotta)", async t => {
  const root = dir(t);
  writeFileSync(join(root, "worker.ts"), WORKER);
  let lost = 0, rounds = 0;
  for (; rounds < 12 && !lost; rounds++) {
    const target = join(root, `t${rounds}`), counter = join(root, `c${rounds}`);
    mkdirSync(target + ".lock");
    const old = new Date(Date.now() - 60_000); utimesSync(target + ".lock", old, old);
    const procs = Array.from({ length: 6 }, () => Bun.spawn(["bun", join(root, "worker.ts"), target, counter, "10"], { stdout: "pipe", stderr: "pipe" }));
    await Promise.all(procs.map(p => p.exited));
    lost = 60 - Number(readFileSync(counter, "utf8"));
  }
  assert.equal(lost, 0, `${lost} aggiornamenti persi (round ${rounds})`);
}, 120_000);
