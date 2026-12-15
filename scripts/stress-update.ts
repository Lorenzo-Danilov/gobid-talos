import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkForTalosUpdate, parseUpdateVersion, productionTagCandidates, taggedCommitIsOnBranch, updateFromRelease } from "../src/core/update-check.js";
import { effectivePolicy, policyFromConfig, updatePolicyState } from "../src/core/update-policy.js";
import { takeAutoUpdateResult } from "../src/core/update-auto.js";
import { parseUpdateCommandArgs } from "../src/tui/talos-update.js";
import { modelCompleteAnswer, modelCompleteArg, modelCompleteDetails } from "../src/tui/model-complete-presentation.js";
import { discoveryMissing, discoveryNoticeText } from "../src/tui/discovery-notice.js";

const iterations = Number(process.argv[2] ?? "20000");
const findings: { area: string; detail: string }[] = [];
const report = (area: string, detail: string) => { if (findings.filter(f => f.area === area).length < 5) findings.push({ area, detail }); };
let seed = Number(process.env.STRESS_SEED ?? Date.now() % 2147483647);
const firstSeed = seed;
const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!;
const CONTROL = /[\u0000-\u001f\u007f\u009b]/;

const atoms = ["", "0", "1", "01", "9".repeat(40), "-1", "v", ".", "-", "+", "rc", "beta.1", "\n", "\u001b[2J", "..", "/", "%2F", " ",
  "\u0000", "é", "\u{1F600}", "$(id)", ";", "--help", "refs/heads/x", "\u202e", "\r", "\t"];
function junkString(): string {
  const parts = Math.floor(random() * 7);
  let text = random() < 0.5 ? "v" : "";
  for (let i = 0; i < parts; i++) text += random() < 0.6 ? String(Math.floor(random() * 30)) + pick([".", "-", "+", ""]) : pick(atoms);
  return text;
}
function junkValue(depth = 0): unknown {
  const kind = Math.floor(random() * (depth > 2 ? 6 : 9));
  switch (kind) {
    case 0: return null;
    case 1: return random() * 1e6;
    case 2: return random() < 0.5;
    case 3: return junkString();
    case 4: return undefined;
    case 5: return "x".repeat(Math.floor(random() * 300));
    case 6: return Array.from({ length: Math.floor(random() * 5) }, () => junkValue(depth + 1));
    case 7: return Object.fromEntries(Array.from({ length: Math.floor(random() * 5) },
      () => [pick(["name", "tag_name", "status", "update", "autoupdate", "ignoreUpdates", "__proto__", "constructor", junkString()]), junkValue(depth + 1)]));
    default: return { name: junkString() };
  }
}
function compare(a: string, b: string): number {
  const x = parseUpdateVersion(a)!.core, y = parseUpdateVersion(b)!.core;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]! ? 1 : -1;
  return 0;
}
function guard(area: string, input: unknown, run: () => void): void {
  try { run(); } catch (error) { report(area, `eccezione ${String(error).slice(0, 120)} con ${JSON.stringify(input)?.slice(0, 160)}`); }
}

function fuzzVersions(): void {
  for (let i = 0; i < iterations; i++) {
    const current = random() < 0.7 ? `${Math.floor(random() * 4)}.${Math.floor(random() * 12)}.${Math.floor(random() * 12)}` : junkString();
    const tag = random() < 0.5 ? `v${Math.floor(random() * 4)}.${Math.floor(random() * 12)}.${Math.floor(random() * 12)}` : junkString();
    guard("versioni", { current, tag }, () => {
      const update = updateFromRelease(current, { tag_name: tag, draft: false, prerelease: false });
      if (!update) return;
      if (CONTROL.test(update.tag) || CONTROL.test(update.version)) report("versioni", `caratteri di controllo accettati: ${JSON.stringify(update.tag)}`);
      if (parseUpdateVersion(update.version)?.prerelease) report("versioni", `prerelease proposta: ${update.tag}`);
      const now = parseUpdateVersion(current)!;
      if (!now.prerelease && compare(update.version, now.version) <= 0) report("versioni", `downgrade o stessa versione: ${current} -> ${tag}`);
    });
  }
}

function fuzzTags(): void {
  for (let i = 0; i < iterations / 10; i++) {
    const tags = random() < 0.2 ? junkValue() : Array.from({ length: Math.floor(random() * 40) }, () => random() < 0.5
      ? { name: `v${Math.floor(random() * 3)}.${Math.floor(random() * 20)}.${Math.floor(random() * 20)}` } : junkValue());
    guard("tag", tags, () => {
      const list = productionTagCandidates("1.0.0", tags);
      if (list.length > 3) report("tag", `piu' di 3 candidati: ${list.length}`);
      for (let k = 1; k < list.length; k++) if (compare(list[k - 1]!.version, list[k]!.version) < 0) report("tag", "candidati non ordinati");
      for (const update of list) if (compare(update.version, "1.0.0") <= 0) report("tag", `candidato non piu' nuovo: ${update.tag}`);
      taggedCommitIsOnBranch(junkValue());
    });
  }
  const huge = Array.from({ length: 200_000 }, (_, k) => ({ name: `v${k % 50}.${k % 97}.${k % 89}` }));
  const start = performance.now();
  productionTagCandidates("0.0.1", huge);
  const elapsed = performance.now() - start;
  if (elapsed > 1500) report("tag", `200k tag ordinati in ${elapsed.toFixed(0)} ms`);
  perf.tags200k = Number(elapsed.toFixed(1));
}

async function fuzzNetwork(): Promise<void> {
  const scenarios: [string, typeof fetch][] = [
    ["tag con nome ostile", (async (url: string) => String(url).includes("/tags")
      ? Response.json([{ name: "v9.9.9/../../evil" }, { name: "v9.9.9?x=1" }, { name: "v2.0.0" }])
      : Response.json({ status: String(url).includes("v2.0.0") ? "ahead" : "ahead" })) as never],
    ["compare sempre ahead ma tag fuori formato", (async (url: string) => String(url).includes("/tags")
      ? Response.json([{ name: "2.0.0" }, { name: "V2.0.0" }]) : Response.json({ status: "ahead" })) as never],
    ["risposta enorme", (async (url: string) => String(url).includes("/tags")
      ? new Response("[" + Array.from({ length: 50_000 }, (_, k) => `{"name":"v0.${k % 9}.${k % 7}"}`).join(",") + "]")
      : Response.json({ status: "behind" })) as never],
    ["JSON rotto", (async () => new Response("{\"status\":")) as never],
    ["redirect", (async () => new Response("", { status: 302, headers: { location: "https://evil.example" } })) as never],
  ];
  for (const [name, fetcher] of scenarios) {
    const urls: string[] = [];
    const start = performance.now();
    try {
      const update = await checkForTalosUpdate({ currentVersion: "1.0.0", env: {}, cwd: ".", timeoutMs: 2_500,
        fetch: (async (url: string, init?: RequestInit) => { urls.push(String(url)); return fetcher(url as never, init); }) as typeof fetch,
        run: async () => { throw new Error("gh non disponibile"); } });
      if (update && (update.tag.includes("/") || update.tag.includes("?"))) report("rete", `${name}: tag ostile proposto ${update.tag}`);
      if (name === "compare sempre ahead ma tag fuori formato" && update && update.tag !== "2.0.0") report("rete", `${name}: proposto ${update.tag}`);
      if (urls.some(url => !url.startsWith("https://api.github.com/repos/") || /\.\.\/|\?x=/.test(url.split("?per_page")[0]!.replace(/\?per_page=100$/, "")))) {
        report("rete", `${name}: URL non atteso ${urls.find(url => /\.\.|evil/.test(url))}`);
      }
    } catch (error) { report("rete", `${name}: eccezione ${String(error).slice(0, 120)}`); }
    if (performance.now() - start > 3_000) report("rete", `${name}: oltre il budget (${(performance.now() - start).toFixed(0)} ms)`);
  }
  const stalled = performance.now();
  await checkForTalosUpdate({ currentVersion: "1.0.0", env: {}, cwd: ".", timeoutMs: 300,
    fetch: ((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("abort"))))) as never,
    run: (command) => new Promise((resolve) => setTimeout(() => resolve("[]"), Math.max(0, (command.timeoutMs ?? 0) + 5_000))) });
  const stall = performance.now() - stalled;
  perf.stalledCheckMs = Number(stall.toFixed(0));
  if (stall > 1_500) report("rete", `rete bloccata: il controllo dura ${stall.toFixed(0)} ms con budget 300 ms (fallback gh non interrotto)`);
}

function fuzzPolicy(): void {
  const base = mkdtempSync(join(tmpdir(), "talos-stress-policy-"));
  try {
    const home = join(base, "home"), project = join(base, "project");
    mkdirSync(join(home, ".talos"), { recursive: true }); mkdirSync(join(project, ".talos"), { recursive: true });
    const env = { HOME: home, TALOS_CONFIG_DIR: join(home, ".talos") } as NodeJS.ProcessEnv;
    for (let i = 0; i < iterations / 20; i++) {
      const user = junkValue(), local = junkValue();
      const raw = (value: unknown) => random() < 0.15 ? junkString() : JSON.stringify(value) ?? "";
      writeFileSync(join(home, ".talos", "config.json"), raw(user));
      writeFileSync(join(project, ".talos", "config.json"), raw(local));
      guard("policy", { user, local }, () => {
        const state = updatePolicyState(env, [project]);
        if (!["disable", "notify", "auto"].includes(state.policy)) report("policy", `valore inatteso ${state.policy}`);
        const userOnly = updatePolicyState(env, []).policy;
        if (state.policy !== userOnly && state.policy !== "disable") report("policy", `il progetto ha alzato la policy: ${userOnly} -> ${state.policy}`);
        for (const method of ["git", "package", "native", "unknown"] as const) {
          const effective = effectivePolicy(state.policy, method);
          if (effective === "auto" && method !== "package") report("policy", `auto su ${method}`);
        }
        policyFromConfig(local as never);
      });
    }
    for (const content of ["{\"version\":\"$(rm)\",\"ok\":true,\"at\":1}", "[]", "null", "\u0000", "{\"version\":\"1.0.0\",\"ok\":\"yes\",\"at\":1}"]) {
      writeFileSync(join(home, ".talos", "update-result.json"), content);
      guard("risultato", content, () => { if (takeAutoUpdateResult(env) !== null) report("risultato", `record non valido accettato: ${content}`); });
    }
  } finally { rmSync(base, { recursive: true, force: true }); }
}

function fuzzCommandArgs(): void {
  for (let i = 0; i < iterations / 4; i++) {
    const args = Array.from({ length: Math.floor(random() * 4) }, () => random() < 0.3 ? pick(["--after", "update", "1.2.3"]) : junkString());
    guard("argomenti", args, () => {
      const parsed = parseUpdateCommandArgs(args);
      if (parsed.kind === "target" && (CONTROL.test(parsed.version) || !parseUpdateVersion(parsed.version))) report("argomenti", `versione accettata ${JSON.stringify(parsed.version)}`);
      if (parsed.kind === "worker" && !(parsed.parentPid > 0)) report("argomenti", `pid non valido ${parsed.parentPid}`);
    });
  }
}

function fuzzPresentation(): void {
  for (let i = 0; i < iterations / 4; i++) {
    const input = random() < 0.5 ? { prompt: `Pagina: ${junkString()}\n\nRichiesta: ${junkString()}`, model: junkValue() } : junkValue() as Record<string, unknown>;
    const output = random() < 0.5 ? JSON.stringify(junkValue()) : JSON.stringify({ isAnswered: true, text: junkString(), model: junkString() });
    guard("presentazione", { input, output }, () => {
      const safeInput = input && typeof input === "object" && !Array.isArray(input) ? input : {};
      const arg = modelCompleteArg(safeInput, output);
      if (CONTROL.test(arg)) report("presentazione", `caratteri di controllo nella riga: ${JSON.stringify(arg).slice(0, 120)}`);
      modelCompleteAnswer(output, random() < 0.3);
      modelCompleteDetails(safeInput, output, false);
      const missing = discoveryMissing(output);
      if (missing) discoveryNoticeText({ input: safeInput }, "partial", missing);
    });
  }
}

async function raceLock(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "talos-stress-lock-"));
  const workers = 24, rounds = 15;
  let doubleClaims = 0;
  const script = `import { claimAutoUpdate } from ${JSON.stringify(new URL("../src/core/update-auto.ts", import.meta.url).pathname)};
    const env = { TALOS_CONFIG_DIR: process.argv[2] };
    const at = Number(process.argv[3]); while (Date.now() < at) {}
    console.log(claimAutoUpdate(env, process.pid) ? "WIN" : "LOSE");
    setTimeout(() => {}, 1500);`;
  writeFileSync(join(dir, "claim.ts"), script);
  try {
    for (let round = 0; round < rounds; round++) {
      const config = join(dir, `round-${round}`);
      const at = Date.now() + 600;
      const outputs = await Promise.all(Array.from({ length: workers }, () => new Promise<string>(resolve => {
        const child = spawn("bun", [join(dir, "claim.ts"), config, String(at)], { stdio: ["ignore", "pipe", "ignore"] });
        let text = "";
        child.stdout.on("data", chunk => { text += chunk; });
        child.on("close", () => resolve(text.trim()));
      })));
      const wins = outputs.filter(value => value === "WIN").length;
      if (wins > 1) doubleClaims++;
    }
    perf.lockRounds = rounds; perf.lockDoubleClaims = doubleClaims;
    if (doubleClaims) report("lock", `${doubleClaims}/${rounds} giri con piu' processi che hanno preso il lock dell'aggiornamento automatico`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const perf: Record<string, number> = {};
const started = performance.now();
fuzzVersions();
fuzzTags();
await fuzzNetwork();
fuzzPolicy();
fuzzCommandArgs();
fuzzPresentation();
if (!process.argv.includes("--no-race")) await raceLock();
console.log(JSON.stringify({ seed: firstSeed, iterations, elapsedMs: Math.round(performance.now() - started), perf, findings }, null, 2));
process.exit(findings.length ? 1 : 0);
