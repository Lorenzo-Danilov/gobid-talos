import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildConfig, InvalidConfigError } from "../src/core/config.js";
import { renderStartup } from "../src/tui/branding.js";
import { renderBlockLogo, renderGobidGroupTerminalLogo } from "../src/tui/logo.js";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "talos-config-"));
}

const cleanEnv = { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv;

test("config: JSON vuoto, troncato o di forma errata blocca l'avvio prima dei fallback", () => {
  for (const raw of ["", '{"model":"anthropic/claude-opus-5"', "null", "[]"]) {
    const dir = tmp();
    mkdirSync(join(dir, ".talos"));
    const path = join(dir, ".talos", "config.json");
    writeFileSync(path, raw);
    assert.throws(
      () => buildConfig({ cwd: dir, env: cleanEnv }),
      (error) => error instanceof InvalidConfigError
        && error.path === path
        && /JSON Parse error|Unexpected|Expected|radice/i.test(error.message),
    );
  }
});

test("config: carica .talos/config.json e personalizza il tema", () => {
  const dir = tmp();
  mkdirSync(join(dir, ".talos"));
  writeFileSync(join(dir, "TEAM.md"), "Regole team GobidGroup");
  writeFileSync(join(dir, ".talos", "config.json"), JSON.stringify({
    model: "openai/gpt-4o",
    maxTokens: 2048,
    sessionDir: ".cache/talos-sessions",
    contextFiles: ["TEAM.md", "../secrets.md"],
    systemAppend: "Rispondi in italiano tecnico.",
    ui: {
      banner: "custom",
      logoLines: ["CUSTOM GOBIDGROUP"],
      prompt: "talos> ",
      accentColor: "magenta",
      showMeta: false,
    },
  }));

  const cfg = buildConfig({ cwd: dir, env: cleanEnv });

  assert.equal(cfg.model, "openai/gpt-4o");
  assert.equal(cfg.maxTokens, 2048);
  assert.equal(cfg.sessionDir, join(dir, ".cache", "talos-sessions"));
  assert.deepEqual(cfg.contextFiles, ["TEAM.md", "../secrets.md"]);
  assert.deepEqual(cfg.loadedConfigFiles, [join(dir, ".talos", "config.json")]);
  assert.match(cfg.system, /Regole team GobidGroup/);
  assert.match(cfg.system, /Rispondi in italiano tecnico/);
  assert.equal(cfg.ui.banner, "custom");
  assert.deepEqual(cfg.ui.logoLines, ["CUSTOM GOBIDGROUP"]);
  assert.equal(cfg.ui.prompt, "talos> ");
  assert.equal(cfg.ui.accentColor, "magenta");
  assert.equal(cfg.ui.showMeta, false);
});

test("config: env e flag modello hanno priorita' sul file", () => {
  const dir = tmp();
  const cfg = buildConfig({
    cwd: dir,
    model: "anthropic/claude-opus-4-8",
    env: {
      TALOS_NO_GLOBAL_CONFIG: "1",
      TALOS_MODEL: "openai/gpt-4o",
      TALOS_BANNER: "minimal",
      TALOS_PROMPT: "v> ",
      TALOS_SHOW_META: "false",
    } as NodeJS.ProcessEnv,
  });

  assert.equal(cfg.model, "anthropic/claude-opus-4-8");
  assert.equal(cfg.ui.banner, "minimal");
  assert.equal(cfg.ui.prompt, "v> ");
  assert.equal(cfg.ui.showMeta, false);
});

test("startup: banner default mostra il logo GobidGroup Terminal a blocchi", () => {
  const cfg = buildConfig({ cwd: tmp(), env: cleanEnv });
  const out = renderStartup(cfg);
  const logo = renderGobidGroupTerminalLogo().join("\n");

  if (logo) assert.match(logo, /[█▀▄]/);
  assert.match(renderBlockLogo('<svg viewBox="0 0 10 10"><path d="M0 0 L10 0 L10 10 L0 10 Z"/></svg>').join("\n"), /[█▀▄]/);
  assert.doesNotMatch(logo, /[@%#]/);
  if (logo) assert.match(out, /[█▀▄]/);
  assert.match(out, /GobidGroup Talos/);
});

test("config: TALOS_CONTEXT_1M imposta la finestra a 1M", () => {
  const cfg = buildConfig({ cwd: process.cwd(), env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CONTEXT_1M: "1" } as NodeJS.ProcessEnv });
  assert.equal(cfg.contextWindow, 1_000_000);
});

test("config: TALOS_CONTEXT_WINDOW numerico ha precedenza", () => {
  const cfg = buildConfig({ cwd: process.cwd(), env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_CONTEXT_WINDOW: "500000", TALOS_CONTEXT_1M: "1" } as NodeJS.ProcessEnv });
  assert.equal(cfg.contextWindow, 500_000);
});

test("config: profilo host chat usa il system minimale ma conserva contesto e append", () => {
  const dir = tmp();
  mkdirSync(join(dir, ".talos"));
  writeFileSync(join(dir, "SYSTEM.md"), "PROJECT_CONTEXT_SENTINEL");
  writeFileSync(join(dir, ".talos", "config.json"), JSON.stringify({
    systemAppend: "SYSTEM_APPEND_SENTINEL",
  }));

  const cfg = buildConfig({
    cwd: dir,
    env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_HOST_PROFILE: "chat" } as NodeJS.ProcessEnv,
  });

  assert.match(cfg.system, /^# Talos/m);
  assert.match(cfg.system, /language the user writes in/);
  assert.doesNotMatch(cfg.system, /actually call team_engage/);
  assert.match(cfg.system, /PROJECT_CONTEXT_SENTINEL/);
  assert.match(cfg.system, /SYSTEM_APPEND_SENTINEL/);
  assert.doesNotMatch(cfg.system, /Metodo GobidGroup\/Danilov nativo/);
  assert.doesNotMatch(cfg.system, /notazione Danilov/);
});

test("config: default e profili sconosciuti usano la guida della chat", () => {
  for (const profile of [undefined, "unknown"]) {
    const cfg = buildConfig({
      cwd: tmp(),
      env: {
        TALOS_NO_GLOBAL_CONFIG: "1",
        ...(profile ? { TALOS_HOST_PROFILE: profile } : {}),
      } as NodeJS.ProcessEnv,
    });
    assert.match(cfg.system, /^# Talos/m);
    assert.doesNotMatch(cfg.system, /Metodo GobidGroup\/Danilov nativo/);
  }
});

test("config: il profilo legacy usa la voce naturale", () => {
  const cfg = buildConfig({
    cwd: tmp(),
    env: { TALOS_NO_GLOBAL_CONFIG: "1", TALOS_HOST_PROFILE: "danilov" } as NodeJS.ProcessEnv,
  });

  assert.match(cfg.system, /^# Talos/m);
  assert.doesNotMatch(cfg.system, /Metodo GobidGroup\/Danilov nativo/);
});
