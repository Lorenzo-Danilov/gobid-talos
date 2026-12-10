import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { diagramFiles, MEMORY_TEXT, renderMemoryDiagram, renderTalosmemDiagram, TALOSMEM_TEXT } from "../scripts/memory-diagram.mjs";

const root = resolve(import.meta.dir, "..");
const readmes = { en: "README.md", it: "README.it.md", es: "README.es.md", de: "README.de.md" } as const;

test("memory diagram: gli SVG salvati coincidono con lo script", () => {
  const files = diagramFiles();
  expect(files).toHaveLength(8);
  for (const [path, svg] of files) expect(readFileSync(path, "utf8")).toBe(svg);
});

test("memory diagram: ogni lingua ha le cinque righe e i cinque archivi", () => {
  for (const text of Object.values(MEMORY_TEXT)) {
    expect(text.active).toHaveLength(5);
    expect(text.stores.map((item: readonly string[]) => item[0]).filter((name: string) => name.endsWith("/"))).toEqual(["sessions/", "memory/", "code-wiki/", "vault/"]);
    expect(text.out).toHaveLength(5);
    expect(text.back).toEqual(["recall", "output_page", "memory_read", "code_map", expect.any(String)]);
    expect(renderMemoryDiagram(text)).not.toContain("undefined");
  }
});

test("talosmem diagram: tre sezioni, quattro passi di recall e stili chiaro e scuro", () => {
  for (const text of Object.values(TALOSMEM_TEXT)) {
    expect(text.steps).toHaveLength(4);
    expect(text.kinds).toHaveLength(5);
    const svg = renderTalosmemDiagram(text);
    expect(svg).toContain("prefers-color-scheme:dark");
    expect(svg).not.toContain("undefined");
  }
});

test("i README mostrano il diagramma della memoria nella propria lingua", () => {
  for (const [lang, file] of Object.entries(readmes)) {
    const text = readFileSync(resolve(root, file), "utf8");
    expect(text).toContain(`assets/memory/memory.${lang}.svg`);
    expect(text.indexOf(`memory.${lang}.svg`)).toBeLessThan(text.indexOf(`talosmem.${lang}.svg`));
    expect(text.indexOf(`memory.${lang}.svg`)).toBeLessThan(text.indexOf("<!-- talos-bench:start -->"));
  }
});
