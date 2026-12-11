import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ARCHITECTURE_TEXT, DIAGRAMS, architectureFiles } from "../scripts/architecture-diagram.mjs";

const root = resolve(import.meta.dir, "..");
const readmes = { en: "README.md", it: "README.it.md", es: "README.es.md", de: "README.de.md" } as const;
const order = ["overview", "turn", "tools", "team", "safety"];

test("architecture diagram: gli SVG salvati coincidono con lo script", () => {
  const files = architectureFiles();
  expect(files).toHaveLength(Object.keys(ARCHITECTURE_TEXT).length * Object.keys(DIAGRAMS).length);
  for (const [path, svg] of files) expect(readFileSync(path, "utf8")).toBe(svg);
});

test("architecture diagram: stessa struttura in ogni lingua, chiaro e scuro, senza titolo visibile", () => {
  for (const text of Object.values(ARCHITECTURE_TEXT)) {
    expect(text.overview.steps).toHaveLength(5);
    expect(text.tools.axes).toHaveLength(17);
    expect(text.tools.steps.map((step: readonly string[]) => step[0]).filter((name: string) => /^(resolve|execute)$/.test(name))).toEqual(["resolve", "execute"]);
    expect(text.safety.modes).toEqual(["normal", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"]);
    expect(text.safety.layers).toHaveLength(6);
    for (const [name, render] of Object.entries(DIAGRAMS)) {
      const svg = render(text[name as keyof typeof text]);
      expect(svg).toContain("prefers-color-scheme:dark");
      expect(svg).not.toContain("undefined");
      expect(svg).not.toContain("NaN");
      expect(svg).not.toContain(`>${text[name as keyof typeof text].title}<`);
    }
  }
});

test("i README mostrano i diagrammi dell'architettura in ordine e nella propria lingua", () => {
  for (const [lang, file] of Object.entries(readmes)) {
    const text = readFileSync(resolve(root, file), "utf8");
    const at = order.map(name => text.indexOf(`assets/architecture/${name}.${lang}.svg`));
    expect(at.every(index => index > 0)).toBe(true);
    const table = text.indexOf("<table>"), end = text.indexOf("</table>");
    const [overview, turn, tools, team, safety] = at as [number, number, number, number, number];
    for (const index of [turn, tools, team]) { expect(index).toBeGreaterThan(table); expect(index).toBeLessThan(end); }
    expect(turn).toBeLessThan(tools); expect(tools).toBeLessThan(team);
    const talosmem = text.indexOf(`assets/memory/talosmem.${lang}.svg`);
    expect(overview).toBeGreaterThan(end); expect(overview).toBeLessThan(talosmem);
    expect(safety).toBeGreaterThan(talosmem); expect(safety).toBeLessThan(text.indexOf("<!-- talos-bench:start -->"));
    const slugs = [...text.matchAll(/^#{2,3} (.+)$/gm)].map(match => match[1]!.trim().toLowerCase().replace(/[^\p{L}\p{N}_\- ]/gu, "").replace(/ /g, "-"));
    const anchors = [...text.matchAll(/(?:href="|\]\()#([^")]+)[")]/g)].map(match => match[1]);
    expect(anchors.length).toBeGreaterThanOrEqual(5);
    for (const anchor of anchors) expect(slugs).toContain(anchor);
  }
});

test("architecture diagram: animazioni solo CSS, ferme con movimento ridotto", () => {
  for (const [path, svg] of architectureFiles()) {
    expect(svg, path).toContain("@keyframes flow");
    expect(svg, path).toContain("pulse");
    expect(svg, path).toContain("prefers-reduced-motion:reduce");
    expect(svg, path).not.toContain("<script");
  }
});
