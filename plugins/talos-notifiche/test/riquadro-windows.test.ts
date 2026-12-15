import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const onWindows = { skip: process.platform !== "win32", timeout: 180_000 };
const root = mkdtempSync(join(tmpdir(), "talos-notifiche-win-"));
const data = join(root, "notifiche");
const talos = join(root, "talos");
process.env.TALOS_NOTIFICHE_DIR = data;
process.env.TALOS_NOTIFICHE_TALOS_DIR = talos;
process.env.TALOS_NOTIFICA_MUTO = "1";
mkdirSync(join(talos, "projects"), { recursive: true });
mkdirSync(data, { recursive: true });
writeFileSync(join(talos, "config.json"), JSON.stringify({ permMode: "default" }));
writeFileSync(join(data, "impostazioni.json"), JSON.stringify({ attive: true, suono: false, secondi: 2 }));

const { suLifecycle, suToolCall } = await import("../src/eventi.ts");
const popup = join(import.meta.dirname, "..", "scripts", "popup.ps1");
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const ctx = { cwd: root, hasUI: false, ui: {} } as never;

function openBoxes(): number {
  const pattern = `*${popup.replace(/'/g, "''")}*`;
  const script = `@(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '${pattern}' -and $_.ProcessId -ne $PID }).Count`;
  return Number(execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim());
}
async function waitClosed(): Promise<number> {
  const start = Date.now();
  for (let i = 0; i < 40 && openBoxes() > 0; i++) await sleep(1000);
  return Date.now() - start;
}

type Frame = { t: number; dx: number; op: number; dy: number };
function runBox(name: string, entry: unknown, exit: unknown): Promise<Frame[]> {
  const trace = join(root, `${name}.txt`);
  const input = { evento: "Prova", corpo: name, secondi: 2, muto: true, dati: data, entrata: entry, uscita: exit, pid: 0 };
  return new Promise((resolve) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", popup, "-J", Buffer.from(JSON.stringify(input)).toString("base64")],
      { windowsHide: true, stdio: "ignore", env: { ...process.env, TALOS_NOTIFICA_TRACCIA: trace } });
    const timer = setTimeout(() => child.kill(), 30_000);
    child.on("close", () => {
      clearTimeout(timer);
      if (!existsSync(trace)) return resolve([]);
      resolve(readFileSync(trace, "utf8").trim().split(/\r?\n/).map((line) => {
        const [t, dx, op, dy] = line.split(" ").map((v) => Number(v.replace(",", ".")));
        return { t: t ?? 0, dx: dx ?? 0, op: op ?? 0, dy: dy ?? 0 };
      }));
    });
  });
}

test("each animation enters, rests in place and leaves", onWindows, async () => {
  await runBox("compile", "destra", "destra");
  const names = ["destra", "basso", "dissolvenza", "nessuna"];
  const traces = await Promise.all(names.map((n) => runBox(n, n, n)));
  const byName = Object.fromEntries(names.map((n, i) => [n, traces[i]!]));
  for (const n of names) {
    assert.ok(byName[n]!.length > 20, n);
    const middle = byName[n]!.find((f) => f.t > 900)!;
    assert.deepEqual([middle.dx, middle.dy, middle.op >= 0.99], [0, 0, true], n);
  }
  assert.ok(byName.destra![0]!.dx > 100 && byName.destra!.at(-1)!.dx > 50);
  assert.ok(byName.basso![0]!.dy > 50 && byName.basso!.at(-1)!.dy > 30);
  assert.ok(byName.dissolvenza!.every((f) => f.dx === 0 && f.dy === 0));
  assert.ok(byName.dissolvenza![0]!.op < 0.5 && byName.dissolvenza!.at(-1)!.op < 0.5);
  assert.ok(byName.nessuna!.every((f) => f.dx === 0 && f.dy === 0 && f.op >= 0.99));
  const odd = await runBox("odd", "$(calc)", 42);
  assert.ok(odd[0]!.dx > 100);
});

test("the box does not take the keyboard focus", onWindows, async () => {
  const probe = join(root, "focus.ps1");
  writeFileSync(probe, "Add-Type -Namespace F -Name W -MemberDefinition '[DllImport(\"user32.dll\")] public static extern System.IntPtr GetForegroundWindow();'\n$a=[F.W]::GetForegroundWindow(); $n=0\nfor($i=0;$i -lt 40;$i++){ Start-Sleep -Milliseconds 100; if([F.W]::GetForegroundWindow() -ne $a){$n++} }\n$n\n");
  const changes = new Promise<string>((resolve) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-File", probe], { windowsHide: true });
    let out = "";
    child.stdout.on("data", (b: Buffer) => { out += b.toString(); });
    child.on("close", () => resolve(out.trim()));
  });
  await sleep(800);
  suLifecycle({ event: "Stop", data: { session_id: "s-a-b", last_assistant_message: "focus" } }, ctx);
  assert.equal(await changes, "0");
  await waitClosed();
});

test("hostile event texts run no code and a burst opens at most four boxes", onWindows, async () => {
  await sleep(11_000);
  const mark = join(root, "ESEGUITO.txt").replace(/\\/g, "/");
  const poisons = [
    `"; New-Item -ItemType File '${mark}' ; "`,
    `$(New-Item -ItemType File '${mark}')`,
    `'); New-Item '${mark}'; ('`,
    `" & echo x > "${mark}" & "`,
    `\u0000\u202e${"A".repeat(20000)}`,
    `\`n New-Item '${mark}'`,
  ];
  const hostile = { cwd: `C:\\x\\"; New-Item '${mark}'; "`, hasUI: false, ui: {} } as never;
  for (const p of poisons) {
    suLifecycle({ event: "Stop", data: { session_id: p, last_assistant_message: p } }, hostile);
    suLifecycle({ event: "PermissionRequest", data: { session_id: "s-a-b", toolName: p, action: p, detail: "SEGRETO " + p } }, hostile);
    suToolCall({ toolName: "ask_user", input: { question: p } }, hostile, p);
  }
  await sleep(2500);
  assert.ok(openBoxes() <= 4);
  assert.ok(await waitClosed() < 15_000);
  assert.equal(existsSync(mark.replace(/\//g, "\\")), false);
  const log = readFileSync(join(data, "eventi.log"), "utf8");
  assert.equal(log.includes("SEGRETO"), false);
  assert.equal((log.match(/Saltato/g) ?? []).length, 14);
});

test("notifications off open no box", onWindows, async () => {
  await sleep(11_000);
  writeFileSync(join(data, "impostazioni.json"), JSON.stringify({ attive: false }));
  suLifecycle({ event: "Stop", data: { session_id: "s-a-b" } }, ctx);
  await sleep(2500);
  assert.equal(openBoxes(), 0);
});
