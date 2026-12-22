import { test } from "node:test";
import assert from "node:assert/strict";
import { applySgr, parseRow, renderRow, renderVideo, standaloneRows, timeline } from "../scripts/readme-video/render.mjs";
import { createDirector, substitute } from "../scripts/readme-video/record.mjs";
import { SCENARIOS } from "../scripts/readme-video/scenarios.mjs";

test("i codici SGR di tmux diventano colori e stili", () => {
  assert.deepEqual(applySgr({}, "1;38;2;254;196;66;48;5;236"), { bold: true, fg: "#FEC442", bg: "#303030" });
  assert.deepEqual(applySgr({ bold: true, fg: "#FFFFFF" }, "0"), {});
  assert.deepEqual(applySgr({ fg: "#FFFFFF", bg: "#000000" }, "39;49"), { fg: undefined, bg: undefined });
  assert.equal(applySgr({}, "91").fg, "#F47067");
});

test("una riga del terminale diventa celle: collegamenti OSC tolti, emoji larghi due celle", () => {
  const cells = parseRow("\x1b]8;;talos:x\x1b\\ok\x1b]8;;\x1b\\ \u{1F600}!", 8);
  assert.equal(cells.length, 8);
  assert.deepEqual(cells.slice(0, 6).map(cell => cell.ch), ["o", "k", " ", "\u{1F600}", "", "!"]);
  assert.equal(parseRow("\x1b[31mA\x1b[0mB", 2)[0]!.style.fg, "#E5534B");
});

test("blocchi e linee verticali sono rettangoli, il testo resta allineato alla griglia", () => {
  const markup = renderRow(parseRow("\u2588 \u2502 hello world", 20));
  assert.equal((markup.match(/<rect/g) ?? []).length, 2);
  assert.match(markup, /<text x="33\.6"[^>]*textLength="92\.4"[^>]*>hello world<\/text>/);
  assert.doesNotMatch(renderRow(parseRow("a < b & c", 10)), /< b|& c/);
});

test("le mezze celle laterali avanzano e occupano solo la loro parte", () => {
  const markup = renderRow(parseRow("▌▐▎ok", 5));
  assert.deepEqual([...markup.matchAll(/<rect x="([\d.]+)"[^>]*width="([\d.]+)"/g)].map(match => [match[1], match[2]]),
    [["0", "4.2"], ["12.6", "4.6"], ["16.8", "2.1"]]);
  assert.match(markup, />ok<\/text>/);
});

test("ogni riga registrata porta con se' lo stile lasciato aperto dalla precedente", () => {
  const rows = standaloneRows(["\x1b[1;38;2;4;5;6;48;2;1;2;3maa", "bb", "\x1b[0mcc", "dd"]);
  assert.deepEqual(parseRow(rows[1]!, 2)[0]!.style, parseRow(rows[0]!, 2)[0]!.style);
  assert.equal(rows[2], "\x1b[1;38;2;4;5;6;48;2;1;2;3m\x1b[0mcc");
  assert.equal(rows[3], "dd");
});

test("le pause lunghe si accorciano e l'ultimo fotogramma resta fermo prima di ricominciare", () => {
  const { starts, total } = timeline([{ t: 0 }, { t: 10 }, { t: 9000 }, { t: 9100 }], { maxGap: 2000, hold: 3000, minGap: 40 });
  assert.deepEqual(starts, [0, 40, 2040, 2140]);
  assert.equal(total, 5140);
});

test("il video riusa le righe uguali, anima solo i cambi e con movimento ridotto mostra l'ultimo stato", () => {
  const frame = (t: number, second: string) => ({ t, lines: ["\x1b[1mTalos", second], cursor: { x: 0, y: 1, visible: true } });
  const svg = renderVideo({ cols: 20, rows: 2, frames: [frame(0, "a"), frame(500, "ab"), frame(900, "abc")] }, { title: "talos — shop" });
  assert.equal((svg.match(/>Talos</g) ?? []).length, 1);
  assert.equal((svg.match(/<use /g) ?? []).length, 4);
  assert.equal((svg.match(/class="z"/g) ?? []).length, 3);
  assert.match(svg, /@keyframes k0\{/);
  assert.match(svg, /prefers-reduced-motion:reduce\)\{\.s \*\{animation:none!important\}\.s \.z\{opacity:1\}/);
  const still = renderVideo({ cols: 20, rows: 2, frames: [frame(0, "a"), frame(500, "ab")] }, { still: true });
  assert.doesNotMatch(still, /animation:k/);
  assert.match(still, /\.s \.z\{opacity:1\}<\/style>/);
});

test("il modello finto segue il copione della conversazione giusta e riusa la revisione di resolve", () => {
  const director = createDirector([
    { when: /lunedi/, replies: [{ text: "no" }] },
    { replies: [{ tool: { name: "resolve", input: { names: ["bash"] } } }, { tool: { name: "execute", input: { revision: "$REV", tool: "bash" } } }] },
  ], "Titolo");
  const tools = [{ name: "resolve" }];
  assert.deepEqual(director({ messages: [{ role: "user", content: "x" }] }), { text: "Titolo" });
  assert.equal(director({ tools, messages: [{ role: "user", content: "ricorda" }] }).tool.name, "resolve");
  const answered = director({ tools, messages: [{ role: "user", content: "ricorda" }, { role: "assistant", content: [] },
    { role: "user", content: [{ type: "tool_result", content: [{ type: "text", text: "{\"status\":\"ready\",\"revision\":\"abc.1\"}" }] }] }] });
  assert.equal(answered.tool.input.revision, "abc.1");
  assert.deepEqual(director({ tools, messages: [{ role: "user", content: "e lunedi?" }] }), { text: "no" });
  assert.deepEqual(substitute({ a: ["$REV", "x"] }, "r"), { a: ["r", "x"] });
});

test("ogni copione ha passi e testi in tutte e quattro le lingue", () => {
  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    assert.ok(scenario.cols >= 100 && scenario.rows >= 24, name);
    for (const lang of ["en", "it", "es", "de"]) {
      assert.ok(scenario.steps(lang).length >= 2, `${name}.${lang}`);
      const typed = scenario.steps(lang).filter(step => step.type).map(step => step.type).join(" ");
      if (lang !== "en" && scenario.scripts(lang).length) assert.notEqual(typed, scenario.steps("en").filter(step => step.type).map(step => step.type).join(" "), `${name}.${lang}`);
    }
  }
});

test("i README mostrano le registrazioni reali nella propria lingua: la sessione in apertura, le altre nella tabella", async () => {
  const { readFileSync, existsSync } = await import("node:fs");
  const readmes = { en: "README.md", it: "README.it.md", es: "README.es.md", de: "README.de.md" };
  for (const [lang, file] of Object.entries(readmes)) {
    const text = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(text, /assets\/terminal\//);
    assert.equal(text.split("node scripts/readme-video.mjs").length - 1, 1, `${file}: la nota sulle registrazioni compare una sola volta`);
    const table = text.indexOf("<table>"), end = text.indexOf("</table>");
    const hero = text.indexOf(`assets/video/session.${lang}.svg`);
    assert.ok(hero > 0 && hero < table, file);
    const clips = ["board", "vault", "safety", "memory", "commands"].map(name => text.indexOf(`assets/video/${name}.${lang}.svg`));
    for (const at of clips) assert.ok(at > table && at < end, file);
    assert.deepEqual([...clips].sort((a, b) => a - b), clips);
    for (const name of Object.keys(SCENARIOS)) assert.ok(text.includes(`assets/video/${name}.${lang}.svg`), `${file}: ${name}`);
    for (const [, path] of text.matchAll(/src="(assets\/[^"]+)"/g)) assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), `${file}: ${path}`);
  }
});
