import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error script JavaScript senza dichiarazioni di tipo
import { BENCH_MARKERS, README_TEXT, renderReadme } from "../scripts/bench-readme.mjs";

const readme = "# Talos\n\n## Usage\n\ntext\n\n## Contributing\n\nend\n";
const report = (turns: number) => ({ turns, runs: 5, model: "claude-sonnet-4-6", measuredAt: "2026-12-09T10:00:00.000Z",
  versions: { talos: "0.1.15", claude: "2.1.332", opencode: "1.19.6" }, machine: { cpu: "CPU", os: "linux" },
  results: [
    { harness: "talos", valid: true, inputTokens: 48691, effectiveTokens: 13708, cacheHitRatio: 0.8421, cacheBreakRuns: 0 },
    { harness: "claude", valid: true, inputTokens: 132065, effectiveTokens: 38773, cacheHitRatio: 0.8317, cacheBreakRuns: 0 },
    { harness: "opencode", valid: false },
  ] });

test("la sezione benchmark entra prima di Contributing con tabelle token e segnaposto dei ms", () => {
  const out = renderReadme(readme, { tokens: { scenarios: { "3-turns": report(3) } } }, README_TEXT["README.md"]);
  assert.ok(out.indexOf(BENCH_MARKERS.start) < out.indexOf("## Contributing"));
  assert.match(out, /\| Talos \| 0\.1\.15 \| 48,691 \| \*\*13,708\*\* \| 84\.2% \| 0 \|/);
  assert.match(out, /\| OpenCode \| 1\.19\.6 \| - \| - \| - \| - \|/);
  assert.match(out, /\| Talos \| - \| _not measured yet_/);
  assert.match(out, /\| jcode \| 0\.92\.14 \| 14\.0 ms \| 48\.7 ms \| 10\.4 MB \| _claimed by jcode\.sh/);
});

test("rigenerare sostituisce solo il blocco tra i marcatori e accetta i ms misurati", () => {
  const store = { tokens: { scenarios: { "8-turns": report(8), "3-turns": report(3) } },
    startup: { measuredAt: "2026-12-09T11:00:00.000Z", machine: { cpu: "CPU", os: "linux" },
      harnesses: { talos: { version: "0.1.15", firstFrameMs: { median: 12.345 }, firstInputMs: 30.1, pssMb: 50, runs: 10 },
        jcode: { version: "0.92.14", firstFrameMs: 15, firstInputMs: 40, pssMb: 9.9, runs: 10 } } } };
  const italian = readme.replace("## Contributing", "## Contribuire");
  const once = renderReadme(italian, store, README_TEXT["README.it.md"]);
  const twice = renderReadme(once, store, README_TEXT["README.it.md"]);
  assert.equal(twice, once);
  assert.equal(once.split(BENCH_MARKERS.start).length, 2);
  assert.ok(once.indexOf("**3 turni**") < once.indexOf("**8 turni**"));
  const withRealistic = renderReadme(italian, { tokens: { scenarios: { "8-turns-realistic": { ...report(8), realistic: true }, "8-turns": report(8) } } }, README_TEXT["README.it.md"]);
  assert.ok(withRealistic.indexOf("**8 turni**") < withRealistic.indexOf("**8 turni · richieste di lunghezza realistica"));
  assert.match(once, /\| Talos \| 0\.1\.15 \| 12,3 ms \| 30,1 ms \| 50,0 MB \| n=10 \|/);
  assert.match(once, /\| Talos \| 0\.1\.15 \| 48\.691 \| \*\*13\.708\*\* \| 84,2% \| 0 \|/);
  assert.doesNotMatch(once, /dichiarato da jcode\.sh/);
  const partial = renderReadme(italian, { startup: { harnesses: { claude: { version: "2.1.332", firstFrameMs: 281.5, runs: 10 } } } }, README_TEXT["README.it.md"]);
  assert.match(partial, /\| Claude Code \| 2\.1\.332 \| 281,5 ms \| _il testo digitato all'avvio non compare_ \|/);
  assert.match(partial, /\| OpenCode \| - \| _non ancora misurato_ \|/);
  assert.ok(once.indexOf(BENCH_MARKERS.end) < once.indexOf("## Contribuire"));
});

test("ogni README ha il proprio punto di inserimento", () => {
  assert.deepEqual(Object.keys(README_TEXT).sort(), ["README.de.md", "README.es.md", "README.it.md", "README.md"]);
  assert.throws(() => renderReadme("# senza sezioni\n", {}, README_TEXT["README.md"]), /anchor/);
});

test("memoria, Mermaid e ricerca compaiono solo con i dati e con le note sui confronti", () => {
  const empty = renderReadme(readme, {}, README_TEXT["README.md"]);
  assert.doesNotMatch(empty, /Memory per session|Mermaid rendering|Code search for agents/);
  const store = {
    startup: { harnesses: { talos: { version: "0.1.15 (native)", firstFrameMs: 11.8, firstInputMs: 12.6, runs: 10 }, "talos-bun": { version: "0.1.15", firstFrameMs: 23.1, firstInputMs: 24.9, runs: 10 } } },
    memory: { sessions: 3, rounds: 3, report: [{ target: "native", firstSessionMb: 83.8, extraPerSessionMb: 36.1, totals: [{ processes: 1 }] }, { target: "jcode", firstSessionMb: 28.6, extraPerSessionMb: 10.6, totals: [{ processes: 1 }] }] },
    mermaid: { runtime: "node v24.19.0", iterations: 200, rows: [{ case: "flowchart", svgMs: { mean: 0.166 }, terminalMs: { mean: 0.2 }, mmdrLibraryMs: 1.49, mmdrCliMs: { mean: 86.4 } }, { case: "pie", supported: false }] },
    search: [{ runtime: "bun 1.4.2", files: 1601, runs: 20, talos: { grep: { warmMs: { mean: 7.9 }, coldMs: 30 }, find: { warmMs: { mean: 11.1 }, coldMs: 100 }, outline: { warmMs: { mean: 0.1 }, coldMs: 1 } },
      rgProcessMs: { mean: 9.5 }, agentgrepProcessMs: { grep: { mean: 16.9 }, find: { mean: 16 }, outline: { mean: 1.9 } } }],
  };
  const out = renderReadme(readme, store, README_TEXT["README.md"]);
  assert.match(out, /\| Talos \(Bun\) \| 0\.1\.15 \| 23\.1 ms \| 24\.9 ms \|/);
  assert.ok(out.indexOf("| Talos | 0.1.15 (native)") < out.indexOf("| Talos (Bun)"));
  assert.match(out, /placeholder drawn before the app is loaded/);
  assert.match(out, /\| Talos \(native\) \| 83\.8 MB \| 36\.1 MB \| 1 \|/);
  assert.match(out, /\| jcode _\(client only, not comparable\)_ \| 28\.6 MB/);
  const thin = renderReadme(readme, { memory: { sessions: 3, rounds: 3, report: [{ target: "thin", firstSessionMb: 72.3, extraPerSessionMb: 9, totals: [{ processes: 2 }] }] } }, README_TEXT["README.md"]);
  assert.match(thin, /\| Talos \(--thin\) \| 72\.3 MB \| 9\.0 MB \| 2 \|/);
  assert.match(out, /\| flowchart \| 0\.166 ms \| 0\.200 ms \| 1\.49 ms \| 86\.4 ms \|/);
  assert.match(out, /\| pie \| _not supported_ \|/);
  assert.match(out, /Talos covers 4 diagram types, mmdr 23/);
  assert.match(out, /\| grep \| 7\.90 ms \| 30\.0 ms \| 16\.9 ms \| 9\.5 ms \|/);
  assert.match(out, /their time includes process startup/);
});

test("la sintesi confronta gli harness dai dati, con il migliore in grassetto", () => {
  const store = { tokens: { scenarios: { a: report(3), b: report(8) } },
    startup: { harnesses: { talos: { firstFrameMs: 12 }, claude: { firstFrameMs: 281.5 }, jcode: { firstFrameMs: 24.7 } } },
    memory: { sessions: 3, rounds: 3, report: [{ target: "native", firstSessionMb: 83.8, extraPerSessionMb: 36.1 }, { target: "jcode", firstSessionMb: 28.6, extraPerSessionMb: 10.6 }] } };
  const out = renderReadme(readme, store, README_TEXT["README.md"]);
  assert.ok(out.indexOf("### At a glance") < out.indexOf("<summary><b>Tokens and prompt cache</b> · Claude Code 2.83x"));
  assert.match(out, /<img src="assets\/bench\/summary\.en\.svg" alt="At a glance" width="100%">/);
  assert.match(out, /\| Talos \| \*\*1\.00x\*\* \| \*\*12\.0 ms\*\* \| 36\.1 MB \|/);
  assert.match(out, /\| Claude Code \| 2\.83x \| 281\.5 ms \| - \|/);
  assert.match(out, /\| OpenCode \| - \| - \| - \|/);
  assert.match(out, /\| jcode \| - \| 24\.7 ms \| 10\.6 MB _\(client only, not comparable\)_ \|/);
});

test("renderReadme: sezione qualita' Terminal-Bench con risolte e esito per attivita'", () => {
  const quality = { benchmark: "terminal-bench@2.0", model: "claude-opus-5-5", attempts: 1, tasks: ["a-task", "b-task"],
    harnesses: { talos: { version: "0.1.15", total: 2, solved: 1, errors: 0, perTask: { "a-task": { reward: 1, agentSeconds: 120 }, "b-task": { reward: 0, agentSeconds: 240 } } },
      claude: { version: "2.1.332", total: 2, solved: 0, errors: 1, perTask: { "a-task": { reward: 0, agentSeconds: 60, error: "AgentTimeoutError" }, "b-task": { reward: 0, agentSeconds: 180 } } } } };
  const out = renderReadme(readme.replace("## Contributing", "## Contribuire"), { quality }, README_TEXT["README.it.md"]);
  assert.match(out, /<summary><b>Qualita': Terminal-Bench 2\.0 \(stima indicativa\)<\/b> · Talos 1\/2<\/summary>/);
  assert.match(out, /\| Talos \| 0\.1\.15 \| \*\*1\/2\*\* \| 3,0 min \|/);
  assert.match(out, /\| Claude Code \| 2\.1\.332 \| 0\/2 \| 2,0 min \|/);
  assert.match(out, /\| a-task \| risolta \| errore \|/);
  assert.match(out, /\| b-task \| non risolta \| non risolta \|/);
  assert.match(out, /> \*\*Stime indicative\.\*\*/);
  assert.match(out, /Stima indicativa: 2 attivita'/);
  assert.match(out, /<img src="assets\/bench\/quality\.it\.svg" alt="Terminal-Bench 2\.0: attivita' risolte" width="70%">/);
  assert.doesNotMatch(renderReadme(readme, {}, README_TEXT["README.md"]), /Terminal-Bench/);
});
