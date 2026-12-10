import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error script JavaScript senza dichiarazioni di tipo
import { barChart, renderCharts } from "../scripts/bench-charts.mjs";
// @ts-expect-error script JavaScript senza dichiarazioni di tipo
import { README_TEXT, chartLabels, renderReadme } from "../scripts/bench-readme.mjs";

const labels = { ...chartLabels(README_TEXT["README.md"]), locale: "en-US", turns: "turns", realistic: "realistic", native: "native", clientOnly: "client only",
  tokensTitle: "Effective tokens", startupTitle: "First frame", memoryTitle: "Memory per extra session", lowerIsBetter: "lower is better",
  positionTitle: "Where Talos stands", positionHint: "bottom left is better", axisFrame: "First frame (ms, log scale)", axisTokens: "Effective tokens vs Talos", better: "faster and cheaper",
  worse: "slower and more expensive", tokensWord: "tokens", positionSource: (n: number) => `Tokens: geometric mean of ${n} scenarios.` };

const store = {
  tokens: { scenarios: { "3-turns": { turns: 3, realistic: false, results: [
    { harness: "talos", valid: true, effectiveTokens: 12958 },
    { harness: "claude", valid: true, effectiveTokens: 38769 },
    { harness: "opencode", valid: false },
  ] } } },
  startup: { harnesses: { talos: { firstFrameMs: { median: 10.6 } }, claude: { firstFrameMs: { median: 272 } }, "node-dist": { firstFrameMs: { median: 28.3 } } } },
  memory: { report: [{ target: "native", extraPerSessionMb: 34.6 }, { target: "jcode", extraPerSessionMb: 9.5 }, { target: "thin", extraPerSessionMb: null }] },
};

test("renderCharts produce un SVG per grafico con il codice lingua nel nome", () => {
  const charts = renderCharts(store, labels);
  assert.deepEqual(Object.keys(charts), ["assets/bench/summary.en.svg", "assets/bench/position.en.svg", "assets/bench/tokens.en.svg", "assets/bench/startup.en.svg", "assets/bench/memory.en.svg"]);
  for (const svg of Object.values(charts)) assert.match(String(svg), /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"[\s\S]*<\/svg>\n$/);
});

test("il grafico dei token salta le righe non valide e abbrevia le migliaia", () => {
  const svg = renderCharts(store, labels)["assets/bench/tokens.en.svg"];
  assert.match(svg, />13\.0k</);
  assert.match(svg, />38\.8k</);
  assert.doesNotMatch(svg, /OpenCode/);
  assert.match(svg, />3 turns</);
});

test("avvio e memoria sono ordinati dal migliore, Talos in giallo e jcode marcato come solo client", () => {
  const charts = renderCharts(store, labels);
  const startup = charts["assets/bench/startup.en.svg"];
  assert.ok(startup.indexOf("Talos (native)") < startup.indexOf("Talos (Node)"));
  assert.ok(startup.indexOf("Talos (Node)") < startup.indexOf("Claude Code"));
  const memory = charts["assets/bench/memory.en.svg"];
  assert.ok(memory.indexOf("jcode (client only)") < memory.indexOf("Talos (native)"));
  assert.match(memory, /fill="#FEC426"/);
  assert.doesNotMatch(memory, /--thin/);
});

test("senza dati non nasce nessun grafico e i testi vengono escapati", () => {
  assert.deepEqual(renderCharts({}, labels), {});
  const svg = barChart({ title: "a < b & c", rows: [{ id: "x", label: "<x>", value: 1, text: "1" }] });
  assert.match(svg, /a &lt; b &amp; c/);
  assert.match(svg, /&lt;x&gt;/);
});

test("la sintesi del README mostra i grafici della sua lingua prima della tabella", () => {
  const readme = "# Talos\n\n### Contributing\n";
  const english = renderReadme(readme, store, README_TEXT["README.md"]);
  assert.match(english, /<img src="assets\/bench\/tokens\.en\.svg" alt="Effective tokens per scenario" width="100%">/);
  assert.match(english, /<img src="assets\/bench\/startup\.en\.svg"[^>]*width="70%">/);
  assert.ok(english.indexOf("summary.en.svg") < english.indexOf("<details>"));
  assert.ok(english.indexOf("<details>") < english.indexOf("tokens.en.svg"));
  assert.ok(english.indexOf("tokens.en.svg") < english.indexOf("| Harness |"));
  const german = renderReadme("# Talos\n\n### Mitwirken\n", store, README_TEXT["README.de.md"]);
  assert.match(german, /tokens\.de\.svg/);
  assert.match(renderCharts(store, chartLabels(README_TEXT["README.de.md"]))["assets/bench/tokens.de.svg"], /weniger ist besser/);
});

test("i numeri seguono la lingua del README", () => {
  const svg = renderCharts(store, { ...labels, locale: "it-IT" })["assets/bench/startup.it.svg"];
  assert.match(svg, />10,6 ms</);
});

test("il grafico di posizionamento mette un punto per harness con token e avvio misurati", () => {
  const svg = renderCharts(store, labels)["assets/bench/position.en.svg"];
  assert.match(svg, />Talos</);
  assert.match(svg, />1\.00x tokens · 10\.6 ms</);
  assert.match(svg, />2\.99x tokens · 272\.0 ms</);
  assert.doesNotMatch(svg, /OpenCode|jcode/);
  assert.match(svg, /bottom left is better/);
  assert.match(svg, />Tokens: geometric mean of 1 scenarios\.</);
  assert.equal(svg.match(/<svg x=/g)?.length, 2, "un logo annidato per ogni harness");
  assert.match(svg, /fill="#FEC426"/);
  assert.match(svg, /viewBox="0 0 24 24"><path fill="#FFFFFF"/);
  const onlyTalos = renderCharts({ ...store, startup: { harnesses: { talos: { firstFrameMs: 10.6 } } } }, labels);
  assert.equal(onlyTalos["assets/bench/position.en.svg"], undefined);
});

test("quadro riassuntivo, Mermaid e ricerca: chiaro e scuro, scala logaritmica, solo con i dati", () => {
  const full = { ...store, quality: { harnesses: { talos: { solved: 7, total: 10 } } },
    mermaid: { rows: [{ case: "flowchart", svgMs: { mean: 0.143 }, mmdrLibraryMs: 1.49, mmdrCliMs: { mean: 87.2 } }, { case: "pie", supported: false }] },
    search: [{ talos: { grep: { warmMs: { mean: 5.96 } }, outline: { warmMs: { mean: 0.094 } } }, rgProcessMs: { mean: 9.04 }, agentgrepProcessMs: { grep: { mean: 14.6 } } }] };
  const charts = renderCharts(full, labels);
  const summary = charts["assets/bench/summary.en.svg"];
  assert.match(summary, />3\.0x</);
  assert.match(summary, />10\.6 ms</);
  assert.match(summary, />7\/10</);
  const mermaid = charts["assets/bench/mermaid.en.svg"];
  assert.match(mermaid, />0\.143 ms</);
  assert.match(mermaid, />87\.2 ms</);
  assert.match(mermaid, /log scale/);
  assert.doesNotMatch(mermaid, /pie/);
  assert.match(charts["assets/bench/search.en.svg"], />9\.04 ms</);
  const position = charts["assets/bench/position.en.svg"];
  assert.match(position, />38\.8k · 2\.99x</);
  assert.match(position, /Token use · 3 turns/);
  for (const svg of Object.values(charts)) {
    assert.match(String(svg), /prefers-color-scheme:dark/);
    assert.doesNotMatch(String(svg), /undefined|NaN/);
  }
  assert.equal(renderCharts({ quality: full.quality }, labels)["assets/bench/mermaid.en.svg"], undefined);
});
