import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMermaid, renderMermaidSvg, renderMermaidTerminal, renderMermaidTree, MermaidSyntaxError } from "../src/mermaid/index.js";
import type { GraphDiagram, SequenceDiagram } from "../src/mermaid/model.js";
import { mermaidWidth } from "../src/mermaid/text.js";
import { terminalWidth } from "../src/tui/terminal-text.js";

const flow = `flowchart TD
  A[Start] --> B{Is it?}
  B -->|Yes| C[OK]
  C --> D[Rethink]
  D --> B
  B ---->|No| E[End]`;

test("il parser del flowchart riconosce forme, etichette, catene e gruppi", () => {
  const graph = parseMermaid("graph LR; A((Uno)) -- testo --> B([Due]) & C[(Db)] -.-> D>Flag] ==> E{{Esa}}") as GraphDiagram;
  assert.equal(graph.direction, "LR");
  assert.deepEqual(graph.nodes.map(node => [node.id, node.shape, node.label.join("|")]), [
    ["A", "circle", "Uno"], ["B", "stadium", "Due"], ["C", "cylinder", "Db"], ["D", "asymmetric", "Flag"], ["E", "hexagon", "Esa"],
  ]);
  assert.deepEqual(graph.edges.map(edge => `${edge.from}>${edge.to}:${edge.stroke}:${edge.label}`), [
    "A>B:solid:testo", "A>C:solid:testo", "B>D:dotted:", "C>D:dotted:", "D>E:thick:",
  ]);
});

test("etichette con virgolette, a capo e marcatori di fine arco", () => {
  const graph = parseMermaid("flowchart TB\n  A[\"Riga 1<br/>Riga 2\"] --x B\n  B --o C\n  C <--> D\n  %% commento\n  classDef x fill:#fff") as GraphDiagram;
  assert.deepEqual(graph.nodes[0]!.label, ["Riga 1", "Riga 2"]);
  assert.deepEqual(graph.edges.map(edge => [edge.start, edge.end]), [["none", "cross"], ["none", "circle"], ["arrow", "arrow"]]);
});

test("sequence, class e state vengono analizzati", () => {
  const sequence = parseMermaid("sequenceDiagram\n  participant A as Alice\n  A->>+B: ciao\n  B--)A: ok\n  loop sempre\n  A-xB: stop\n  end") as SequenceDiagram;
  assert.deepEqual(sequence.participants.map(p => p.label), ["Alice", "B"]);
  assert.deepEqual(sequence.steps.map(step => step.type === "message" ? `${step.from}${step.arrow}${step.to}${step.dashed ? "~" : ""}` : step.type),
    ["AfilledB", "BasyncA~", "block", "AcrossB", "end"]);
  const classes = parseMermaid("classDiagram\n  Animal <|-- Duck\n  class Duck{\n    +swim()\n  }\n  List~int~ *-- Duck") as GraphDiagram;
  assert.deepEqual(classes.nodes.find(node => node.id === "Duck")!.label, ["Duck", "+swim()"]);
  assert.equal(classes.nodes.find(node => node.id === "List")!.label[0], "List<int>");
  assert.deepEqual(classes.edges.map(edge => edge.start), ["triangle", "diamond"]);
  const states = parseMermaid("stateDiagram-v2\n  [*] --> Still\n  Still --> [*] : fine") as GraphDiagram;
  assert.deepEqual(states.nodes.map(node => node.shape), ["start", "round", "end"]);
  assert.equal(states.edges[1]!.label, "fine");
});

test("tipo non supportato produce un errore dedicato e il terminale ripiega", () => {
  assert.throws(() => parseMermaid("gantt\n  title x"), MermaidSyntaxError);
  assert.equal(renderMermaidTerminal("gantt\n  title x", 80), null);
});

test("il rendering nel terminale disegna box e frecce senza linee dentro i box", () => {
  const lines = renderMermaidTerminal(flow, 100)!;
  const text = lines.join("\n");
  for (const label of ["Start", "Is it?", "OK", "Rethink", "End", "Yes", "No"]) assert.ok(text.includes(label), label);
  assert.ok(text.includes("▼"));
  for (const line of lines) assert.doesNotMatch(line, /│ [A-Za-z?]+[─│]+\s*│/);
  assert.equal(renderMermaidTerminal(flow, 10), null);
  assert.deepEqual(renderMermaidTerminal("graph LR; A-->B", 80), ["┌───┐     ┌───┐", "│ A │────►│ B │", "└───┘     └───┘"]);
});

test("gli archi lunghi restano dentro la griglia", () => {
  const lines = renderMermaidTerminal("stateDiagram-v2\n  [*] --> Still\n  Still --> [*]\n  Still --> Moving\n  Moving --> Crash\n  Crash --> [*]", 100)!;
  const end = lines.findIndex(line => line.includes("◉"));
  assert.ok(end > 0);
  assert.match(lines[end - 1]!, /▼/);
  const width = Math.max(...lines.map(line => line.length));
  const column = lines.findIndex(line => /Moving/.test(line));
  assert.ok(width > lines[column]!.indexOf("╮") || lines[column]!.includes("│"));
});

test("sequence nel terminale con autonumber, frecce e note", () => {
  const lines = renderMermaidTerminal("sequenceDiagram\n  autonumber\n  Alice->>Bob: Ciao\n  Bob-->>Alice: Ehi\n  Note right of Bob: pensa", 80)!;
  const text = lines.join("\n");
  assert.match(text, /1\. Ciao/);
  assert.match(text, /├─+►│/);
  assert.match(text, /│◄╌+┤/);
  assert.match(text, /\[ pensa \]/);
});

test("l'SVG e' valido, con marcatori e testo escapato", () => {
  const svg = renderMermaidSvg("flowchart LR\n  A[\"a & b\"] -->|x > y| B");
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /a &amp; b/);
  assert.match(svg, /x &gt; y/);
  assert.match(svg, /marker-end="url\(#m-arrow\)"/);
  assert.ok(svg.endsWith("</svg>"));
  for (const source of [flow, "sequenceDiagram\n  A->>B: x\n  Note over A,B: n", "classDiagram\n  A <|-- B", "stateDiagram\n  [*] --> A\n  A --> A"]) {
    const out = renderMermaidSvg(source);
    assert.doesNotMatch(out, /NaN|undefined|Infinity/);
  }
});

test("cicli e grafi grandi vengono disposti in tempi lineari", () => {
  const edges = Array.from({ length: 300 }, (_, i) => `  N${i} --> N${(i * 7 + 3) % 300}`).join("\n");
  const started = performance.now();
  const svg = renderMermaidSvg(`flowchart TD\n${edges}`);
  assert.ok(performance.now() - started < 2000);
  assert.doesNotMatch(svg, /NaN/);
});

test("mermaid nel terminale non usa frecce che la TUI misura larghe due colonne", () => {
  const lines = renderMermaidTerminal("graph LR; A-->B\n  B-->C\n  C-->A", 80)!;
  for (const line of lines) assert.equal(terminalWidth(line), mermaidWidth(line), line);
  const sequence = renderMermaidTerminal("sequenceDiagram\n  Alice->>Bob: Ciao\n  Bob-->>Alice: Ehi", 80)!;
  for (const line of sequence) assert.equal(terminalWidth(line), mermaidWidth(line), line);
});

const pie = 'pie showData title Spese\n  "Affitto" : 60\n  "Cibo & casa" : 30.5\n  "Altro" : 9.5\n  "Vuoto" : 0';

test("a pie becomes labelled bars that fit the terminal", () => {
  const lines = renderMermaidTerminal(pie, 60)!;
  assert.equal(lines[0], "Spese"); assert.equal(lines.length, 4);
  assert.match(lines[1]!, /^Affitto\s+█+ +60% \(60\)$/); assert.match(lines[3]!, /░+ +9\.5% \(9\.5\)$/);
  for (const width of [26, 30, 60, 200]) for (const line of renderMermaidTerminal(pie, width)!) assert.ok(mermaidWidth(line) <= width);
  assert.equal(renderMermaidTerminal(pie, 10), null);
  assert.equal(renderMermaidTree(pie, 60), null);
});

test("a pie becomes an SVG with one slice per value and safe labels", () => {
  const svg = renderMermaidSvg(pie);
  assert.equal(svg.match(/A120,120/g)?.length, 3); assert.match(svg, /Cibo &amp; casa · 30\.5% \(30\.5\)/); assert.match(svg, /Spese/);
  assert.match(renderMermaidSvg('pie\n"Solo" : 5'), /<circle cx="144"/);
  assert.throws(() => parseMermaid("pie\n  title vuoto"), MermaidSyntaxError);
  assert.throws(() => parseMermaid('pie\n  "A" : -3'), MermaidSyntaxError);
});
