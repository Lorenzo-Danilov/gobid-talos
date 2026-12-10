import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MEMORY_TEXT, memoryDiagramPath, renderMemoryDiagram } from "../scripts/memory-diagram.mjs";

const root = resolve(import.meta.dir, "..");
const readmes = { en: "README.md", it: "README.it.md", es: "README.es.md", de: "README.de.md" } as const;

test("memory diagram: gli SVG salvati coincidono con lo script", () => {
  for (const [lang, text] of Object.entries(MEMORY_TEXT)) {
    expect(readFileSync(memoryDiagramPath(lang), "utf8")).toBe(renderMemoryDiagram(text));
  }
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

test("i README mostrano il diagramma della memoria nella propria lingua", () => {
  for (const [lang, file] of Object.entries(readmes)) {
    const text = readFileSync(resolve(root, file), "utf8");
    expect(text).toContain(`assets/memory/memory.${lang}.svg`);
    expect(text.indexOf(`memory.${lang}.svg`)).toBeLessThan(text.indexOf("<!-- talos-bench:start -->"));
  }
});
