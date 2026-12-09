import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const option = (name, fallback) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : fallback; };
const root = resolve(import.meta.dirname, "..");
const fixtures = option("--fixtures");
const mmdr = option("--mmdr");
const iterations = Number(option("--iterations", "200"));
const cliRuns = Number(option("--cli-runs", "20"));
const only = option("--only", "flowchart,class,state,sequence").split(",");
const mmdrLibrary = { flowchart: 1.49, class: 2.51, state: 2.04, sequence: 0.07 };
const { parseMermaid, renderDiagramSvg, renderDiagramText, MermaidSyntaxError } = await import(pathToFileURL(join(root, "dist", "mermaid", "index.js")).href);

const builtIn = {
  flowchart: "flowchart TD\n  A[Start] --> B{Decision}\n  B -->|Yes| C[Process 1]\n  B -->|No| D[Process 2]\n  C --> E[Step 3]\n  D --> E\n  E --> F{Another Check}\n  F -->|Pass| G[Success]\n  F -->|Fail| H[Retry]\n  H --> B\n  G --> I[End]",
  class: "classDiagram\n  Animal <|-- Duck\n  Animal <|-- Fish\n  Animal : +int age\n  Animal : +isMammal()\n  class Duck{\n    +String beakColor\n    +swim()\n  }\n  class Fish{\n    -int sizeInFeet\n    -canEat()\n  }",
  state: "stateDiagram-v2\n  [*] --> Still\n  Still --> [*]\n  Still --> Moving\n  Moving --> Still\n  Moving --> Crash\n  Crash --> [*]",
  sequence: "sequenceDiagram\n  Alice->>John: Hello John, how are you?\n  John-->>Alice: Great!\n  Alice-)John: See you later!",
};

const cases = fixtures
  ? readdirSync(fixtures).filter(file => file.endsWith(".mmd") && only.some(prefix => file.startsWith(prefix))).sort()
    .map(file => ({ name: basename(file, ".mmd"), file: join(fixtures, file), source: readFileSync(join(fixtures, file), "utf8") }))
  : Object.entries(builtIn).filter(([name]) => only.includes(name)).map(([name, source]) => ({ name, file: null, source }));

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return { mean: Number(mean.toFixed(4)), median: Number(median.toFixed(4)), min: Number(sorted[0].toFixed(4)) };
}

function timeLibrary(render) {
  for (let i = 0; i < Math.min(50, iterations); i++) render();
  const samples = [];
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    render();
    samples.push(performance.now() - start);
  }
  return stats(samples);
}

function timeMmdr(file) {
  if (!mmdr || !file) return null;
  const out = mkdtempSync(join(tmpdir(), "talos-mmdr-"));
  try {
    const samples = [];
    for (let i = 0; i < cliRuns + 2; i++) {
      const start = performance.now();
      const result = spawnSync(mmdr, ["-i", file, "-o", join(out, "out.svg"), "-e", "svg"], { encoding: "utf8" });
      const elapsed = performance.now() - start;
      if (result.status !== 0) return { error: (result.stderr || "").slice(0, 120) };
      if (i >= 2) samples.push(elapsed);
    }
    return stats(samples);
  } finally { rmSync(out, { recursive: true, force: true }); }
}

const rows = [];
for (const item of cases) {
  let diagram;
  try { diagram = parseMermaid(item.source); } catch (error) {
    rows.push({ case: item.name, supported: false, reason: error instanceof MermaidSyntaxError ? error.message : String(error) });
    continue;
  }
  const svg = timeLibrary(() => renderDiagramSvg(parseMermaid(item.source)));
  const terminal = timeLibrary(() => renderDiagramText(parseMermaid(item.source), 400));
  const kind = diagram.kind;
  const reference = item.name === kind ? mmdrLibrary[kind] : undefined;
  rows.push({ case: item.name, kind, svgMs: svg, terminalMs: terminal, mmdrLibraryMs: reference ?? null,
    beatsMmdrLibrary: reference === undefined ? null : svg.mean < reference, mmdrCliMs: timeMmdr(item.file) });
}
console.log(JSON.stringify({ runtime: typeof Bun === "undefined" ? `node ${process.version}` : `bun ${Bun.version}`, iterations, rows }, null, 2));
