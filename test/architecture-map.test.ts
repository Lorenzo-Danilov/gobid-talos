import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildArchitectureMap,
  externalPackageName,
  findModuleCycles,
  moduleIdOf,
  normalizeRelPath,
  parsePythonImports,
  renderArchitectureMap,
  resolveRelativeImport,
  scanArchitectureMap,
} from "../src/gobidgroup/architecture-map.js";

describe("moduleIdOf", () => {
  test("raggruppa per i primi N segmenti di directory", () => {
    expect(moduleIdOf("src/core/agent.ts", 2)).toBe("src/core");
    expect(moduleIdOf("src/core/deep/nested.ts", 2)).toBe("src/core");
    expect(moduleIdOf("src/agent.ts", 2)).toBe("src");
    expect(moduleIdOf("test/core.test.ts", 2)).toBe("test");
  });
  test("file alla radice -> (root)", () => {
    expect(moduleIdOf("index.ts", 2)).toBe("(root)");
  });
});

describe("externalPackageName", () => {
  test("pacchetti scoped, subpath e node:", () => {
    expect(externalPackageName("@scope/pkg/sub")).toBe("@scope/pkg");
    expect(externalPackageName("react/jsx-runtime")).toBe("react");
    expect(externalPackageName("node:fs/promises")).toBe("node:fs");
    expect(externalPackageName("typescript")).toBe("typescript");
  });
});

describe("resolveRelativeImport", () => {
  const known = new Set([
    "src/core/agent.ts",
    "src/tools/registry.ts",
    "src/tools/index.ts",
  ]);
  test("risolve la convenzione node16 (.js -> .ts)", () => {
    expect(resolveRelativeImport("src/core/agent.ts", "../tools/registry.js", known))
      .toBe("src/tools/registry.ts");
  });
  test("risolve directory -> index", () => {
    expect(resolveRelativeImport("src/core/agent.ts", "../tools", known))
      .toBe("src/tools/index.ts");
  });
  test("import non risolvibile -> null", () => {
    expect(resolveRelativeImport("src/core/agent.ts", "./missing.js", known)).toBeNull();
  });
  test("normalizeRelPath comprime . e ..", () => {
    expect(normalizeRelPath("src/core/../tools/./x.ts")).toBe("src/tools/x.ts");
  });
});

describe("parsePythonImports", () => {
  test("import assoluti e relativi", () => {
    const py = parsePythonImports([
      "import os",
      "import fastapi.responses",
      "from sqlalchemy import select",
      "from .models import User",
      "from typing import Any",
    ].join("\n"));
    expect(py.externals).toEqual(["os", "fastapi", "sqlalchemy", "typing"]);
    expect(py.relative).toBe(true);
  });
});

describe("findModuleCycles", () => {
  test("rileva il ciclo a due e ignora il DAG", () => {
    const edges = new Map<string, ReadonlySet<string>>([
      ["a", new Set(["b"])],
      ["b", new Set(["a", "c"])],
      ["c", new Set<string>()],
    ]);
    const cycles = findModuleCycles(["a", "b", "c"], edges);
    expect(cycles).toEqual([["a", "b"]]);
  });
  test("nessun ciclo -> lista vuota", () => {
    const edges = new Map<string, ReadonlySet<string>>([["a", new Set(["b"])]]);
    expect(findModuleCycles(["a", "b"], edges)).toEqual([]);
  });
});

describe("buildArchitectureMap", () => {
  const files = [
    { path: "src/core/agent.ts", source: 'import { reg } from "../tools/registry.js";\nexport function runTurn() {}\n' },
    { path: "src/tools/registry.ts", source: 'import { helper } from "../core/agent.js";\nexport class ToolRegistry {}\n' },
    { path: "src/tui/repl.ts", source: 'import { runTurn } from "../core/agent.js";\nimport chalk from "chalk";\nexport function startRepl() {}\n' },
    { path: "src/index.ts", source: 'import { startRepl } from "./tui/repl.js";\n' },
    { path: "test/core.test.ts", source: 'import { runTurn } from "../src/core/agent.js";\ntest("x", () => {});\n' },
  ];
  const map = buildArchitectureMap(files, {
    rootName: "demo",
    packageJson: { bin: { talos: "./src/index.ts" } },
  });

  test("moduli con file, LOC ed export", () => {
    const core = map.modules.find((m) => m.id === "src/core");
    expect(core?.files).toBe(1);
    expect(core?.exports).toBe(1);
    const testMod = map.modules.find((m) => m.id === "test");
    expect(testMod?.testFiles).toBe(1);
  });
  test("dipendenze interne fra moduli risolte", () => {
    expect(map.dependencies).toContainEqual({ from: "src/tui", to: "src/core", count: 1 });
    expect(map.dependencies).toContainEqual({ from: "test", to: "src/core", count: 1 });
  });
  test("il ciclo core <-> tools viene rilevato", () => {
    expect(map.cycles).toContainEqual(["src/core", "src/tools"]);
  });
  test("entry point dal package.json bin + convenzione", () => {
    expect(map.entryPoints).toContainEqual({ file: "src/index.ts", reason: 'package.json bin "talos"' });
  });
  test("dipendenze esterne aggregate", () => {
    expect(map.externals).toContainEqual({ module: "chalk", count: 1 });
  });
  test("render markdown compatto con le sezioni chiave", () => {
    const text = renderArchitectureMap(map);
    expect(text).toContain("# Architettura — demo");
    expect(text).toContain("## Cicli fra moduli");
    expect(text).toContain("CICLO: src/core <-> src/tools");
    expect(text).toContain("## Entry point");
    expect(text).toContain("## Hotspot");
  });
});

describe("scanArchitectureMap", () => {
  test("scan reale su disco con ignore e limiti", () => {
    const dir = mkdtempSync(join(tmpdir(), "talos-arch-"));
    try {
      mkdirSync(join(dir, "src", "core"), { recursive: true });
      mkdirSync(join(dir, "node_modules", "x"), { recursive: true });
      writeFileSync(join(dir, "src", "core", "a.ts"), 'import { b } from "./b.js";\nexport const a = 1;\n');
      writeFileSync(join(dir, "src", "core", "b.ts"), "export const b = 2;\n");
      writeFileSync(join(dir, "node_modules", "x", "ignored.ts"), "export const nope = 0;\n");
      writeFileSync(join(dir, "package.json"), JSON.stringify({ main: "./src/core/a.ts" }));
      const map = scanArchitectureMap(dir);
      expect(map.files).toBe(2);
      expect(map.entryPoints).toContainEqual({ file: "src/core/a.ts", reason: "package.json main" });
      expect(map.truncated).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test("cap sui file -> truncated", () => {
    const dir = mkdtempSync(join(tmpdir(), "talos-arch-cap-"));
    try {
      mkdirSync(join(dir, "src"), { recursive: true });
      for (let i = 0; i < 15; i += 1) writeFileSync(join(dir, "src", `f${i}.ts`), "export const x = 1;\n");
      const map = scanArchitectureMap(dir, { maxFiles: 10 });
      expect(map.truncated).toBe(true);
      expect(map.files).toBe(10);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
