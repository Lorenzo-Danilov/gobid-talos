import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

test("package: distribuisce talos dalla build compilata", () => {
  const file = resolve(import.meta.dir, "..", "package.json");
  const pkg = JSON.parse(readFileSync(file, "utf8")) as {
    name?: string;
    private?: boolean;
    license?: string;
    publishConfig?: { access?: string; provenance?: boolean };
    repository?: { url?: string };
    bin?: Record<string, string>;
    files?: string[];
    scripts?: Record<string, string>;
  };

  expect(pkg.name).toBe("gobidgroup-talos");
  expect(pkg.private).toBeUndefined();
  expect(pkg.license).toBe("SEE LICENSE IN LICENSE");
  const license = readFileSync(resolve(import.meta.dir, "../LICENSE"), "utf8");
  expect(license).toContain("# PolyForm Internal Use License 1.0.0");
  expect(license).not.toContain("Noncommercial");
  expect(license).toContain("Required Notice: To request a commercial license, contact l.danilov@gobidgroup.com.");
  expect(pkg.publishConfig).toEqual({ access: "public", provenance: true });
  expect(pkg.repository?.url).toBe("git+https://github.com/Lorenzo-Danilov/gobid-talos.git");
  expect(pkg.scripts?.["build:native"]).toBe("node scripts/build-native.mjs");
  expect(pkg.bin).toEqual({ talos: "dist/index.js" });
  expect(pkg.files).toEqual(["dist", "!dist/windows", "!dist/vsix", "schemas", "templates"]);
  expect(pkg.scripts?.prepack).toBe("npm run build && node scripts/copy-dashboard.mjs --required");
  expect(readFileSync(resolve(import.meta.dir, "../src/index.ts"), "utf8").split(/\r?\n/)[0]).toBe("#!/usr/bin/env node");
});
