import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolvePackages } from "../src/packages/packages.js";

function isolatedOptions(): { cwd: string; homeDir: string; projectTrusted: boolean } {
  return {
    cwd: mkdtempSync(join(tmpdir(), "talos-cwd-")),
    homeDir: mkdtempSync(join(tmpdir(), "talos-home-")),
    projectTrusted: false,
  };
}

function makePkgByConvention(): string {
  const dir = mkdtempSync(join(tmpdir(), "talos-pkg-"));
  mkdirSync(join(dir, "skills", "foo"), { recursive: true });
  writeFileSync(join(dir, "skills", "foo", "SKILL.md"), "---\ndescription: foo\n---\nbody\n");
  mkdirSync(join(dir, "prompts"), { recursive: true });
  writeFileSync(join(dir, "prompts", "hi.md"), "ciao $1\n");
  mkdirSync(join(dir, "themes"), { recursive: true });
  writeFileSync(join(dir, "themes", "x.json"), JSON.stringify({ name: "x", colors: {} }));
  mkdirSync(join(dir, "extensions"), { recursive: true });
  writeFileSync(join(dir, "extensions", "e.ts"), "export default () => {};\n");
  return dir;
}

test("resolvePackages: convenzioni skills/prompts/themes/extensions", () => {
  const dir = makePkgByConvention();
  const r = resolvePackages({} as NodeJS.ProcessEnv, [dir], isolatedOptions());
  assert.equal(r.skills.length, 1);
  assert.ok(r.skills[0]?.endsWith("foo"));
  assert.equal(r.prompts.length, 1);
  assert.ok(r.prompts[0]?.endsWith("hi.md"));
  assert.equal(r.themeDirs.length, 1);
  assert.equal(r.extensions.length, 1);
  assert.ok(r.extensions[0]?.endsWith("e.ts"));
});

test("resolvePackages: manifest talos in package.json ha priorita'", () => {
  const dir = mkdtempSync(join(tmpdir(), "talos-pkg-"));
  writeFileSync(join(dir, "myskill.md"), "---\ndescription: s\n---\nb\n");
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "p", talos: { skills: ["myskill.md"], prompts: [], themes: [], extensions: [] } }),
  );
  const r = resolvePackages({} as NodeJS.ProcessEnv, [dir], isolatedOptions());
  assert.equal(r.skills.length, 1);
  assert.ok(r.skills[0]?.endsWith("myskill.md"));
});

test("resolvePackages: legge anche TALOS_PACKAGES dall'env", () => {
  const dir = makePkgByConvention();
  const r = resolvePackages({ TALOS_PACKAGES: dir } as unknown as NodeJS.ProcessEnv, [], isolatedOptions());
  assert.ok(r.skills.length >= 1);
});

test("resolvePackages: nessun package -> risorse vuote", () => {
  const r = resolvePackages({} as NodeJS.ProcessEnv, [], isolatedOptions());
  assert.deepEqual(r, { skills: [], prompts: [], themeDirs: [], extensions: [] });
});

test("resolvePackages: legge manifest pi e glob delle risorse", () => {
  const dir = makePkgByConvention();
  writeFileSync(join(dir, "extensions", "ignore.txt"), "no");
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "pi-bundle",
      pi: {
        skills: ["./skills"],
        prompts: ["./prompts/*.md"],
        themes: ["./themes/*.json"],
        extensions: ["./extensions/*.ts"],
      },
    }),
  );
  const r = resolvePackages({} as NodeJS.ProcessEnv, [dir], isolatedOptions());
  assert.equal(r.skills.length, 1);
  assert.equal(r.prompts.length, 1);
  assert.equal(r.themeDirs.length, 1);
  assert.equal(r.extensions.length, 1);
});

test("resolvePackages: riusa i package npm installati da Pi", () => {
  const opts = isolatedOptions();
  const piRoot = join(opts.homeDir, ".pi", "agent");
  const pkg = join(piRoot, "npm", "node_modules", "@demo", "bundle");
  mkdirSync(join(pkg, "extensions"), { recursive: true });
  writeFileSync(join(pkg, "package.json"), JSON.stringify({
    name: "@demo/bundle",
    pi: { extensions: ["./extensions/*.mjs"] },
  }));
  writeFileSync(join(pkg, "extensions", "main.mjs"), "export default () => {};\n");
  mkdirSync(piRoot, { recursive: true });
  writeFileSync(join(piRoot, "settings.json"), JSON.stringify({ packages: ["npm:@demo/bundle@1.2.3"] }));

  const r = resolvePackages({} as NodeJS.ProcessEnv, [], opts);
  assert.equal(r.extensions.length, 1);
  assert.ok(r.extensions[0]?.endsWith(join("extensions", "main.mjs")));
});

test("resolvePackages: i filtri Pi restringono il manifest senza ampliarlo", () => {
  const opts = isolatedOptions();
  const piRoot = join(opts.homeDir, ".pi", "agent");
  const pkg = join(piRoot, "npm", "node_modules", "filtered");
  mkdirSync(join(pkg, "extensions"), { recursive: true });
  writeFileSync(join(pkg, "extensions", "enabled.mjs"), "export default () => {};\n");
  writeFileSync(join(pkg, "extensions", "disabled.mjs"), "export default () => {};\n");
  writeFileSync(join(pkg, "outside.mjs"), "export default () => {};\n");
  writeFileSync(join(pkg, "package.json"), JSON.stringify({
    name: "filtered",
    pi: { extensions: ["extensions/*.mjs"] },
  }));
  mkdirSync(piRoot, { recursive: true });
  writeFileSync(join(piRoot, "settings.json"), JSON.stringify({
    packages: [{ source: "npm:filtered", extensions: ["extensions/enabled.mjs", "outside.mjs"] }],
  }));

  const r = resolvePackages({} as NodeJS.ProcessEnv, [], opts);
  assert.equal(r.extensions.length, 1);
  assert.ok(r.extensions[0]?.endsWith("enabled.mjs"));
});

test("resolvePackages: i package project-local Pi richiedono trust", () => {
  const opts = isolatedOptions();
  const piDir = join(opts.cwd, ".pi");
  const pkg = join(opts.cwd, "local-pi-package");
  mkdirSync(join(pkg, "prompts"), { recursive: true });
  writeFileSync(join(pkg, "prompts", "review.md"), "Review $1\n");
  writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "local", pi: { prompts: ["./prompts"] } }));
  mkdirSync(piDir, { recursive: true });
  writeFileSync(join(piDir, "settings.json"), JSON.stringify({ packages: ["../local-pi-package"] }));

  assert.equal(resolvePackages({} as NodeJS.ProcessEnv, [], opts).prompts.length, 0);
  const trusted = resolvePackages({} as NodeJS.ProcessEnv, [], { ...opts, projectTrusted: true });
  assert.equal(trusted.prompts.length, 1);
});
