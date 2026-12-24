import { test } from "node:test";
import assert from "node:assert/strict";
import { getLanguage, setLanguage, systemLanguage, SUPPORTED_LANGUAGES, tr } from "../src/tui/i18n.js";
import { TRANSLATION_ROWS, TRANSLATIONS } from "../src/tui/i18n-catalog.js";
import { initializeLanguage, saveLanguagePreference } from "../src/tui/language-preference.js";
import { leggiOnboarding, salvaOnboarding, LINGUE, TESTI, consensoAffermativo } from "../src/tui/onboarding.js";
import { firstRun } from "../src/tui/first-run.js";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { BUILTIN_COMMANDS, commandsByCategory } from "../src/tui/commands.js";
import { TASK_STATUS_LABELS } from "../src/tui/task-labels.js";
import { buildTerminalStartup } from "../src/tui/startup.js";
import { buildTerminalWelcome } from "../src/tui/status-line.js";
import { makeTheme } from "../src/tui/branding.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";
import { GOBIDGROUP_DARK } from "../src/tui/theme.js";
import type { TalosUiConfig } from "../src/core/config.js";
import { commandOutput, commandPreview } from "../src/tui/command-transcript.js";
import { mcpOutput, mcpPreview } from "../src/tui/mcp-transcript.js";
import { liveResultSummary } from "../src/tui/live-output.js";
import { renderSelector } from "../src/tui/selector.js";
import { runtimeError } from "../src/tui/runtime-error.js";
import { ReviewStore } from "../src/tui/review-store.js";

test("runtime diagnostics retain counts and unknown details across language changes", () => {
  const original = getLanguage();
  const review = new ReviewStore();
  review.finish(true);
  try {
    for (const [language, interrupted, incomplete] of [
      ["it", "Interrotto", "Risposta incompleta"], ["en", "Interrupted", "Incomplete response"],
      ["es", "Interrumpido", "Respuesta incompleta"], ["de", "Unterbrochen", "Unvollständige Antwort"],
    ] as const) {
      setLanguage(language);
      assert.equal(review.label, interrupted);
      assert.equal(runtimeError("interrotto").toLowerCase(), interrupted.toLowerCase());
      for (const count of [0, 1, 7]) {
        const text = runtimeError(`Risposta incompleta: raggiunto il limite di output dopo ${count} ${count === 1 ? "continuazione" : "continuazioni"}. Il task non e' stato marcato completato; riprendi dalla stessa sessione.`);
        assert.ok(text.startsWith(incomplete), text);
        assert.ok(text.includes(String(count)));
      }
      assert.equal(runtimeError("HTTP 503: request req_123\nprovider details"), "HTTP 503: request req_123\nprovider details");
    }
  } finally { setLanguage(original); }
});

test("account language changes cached command and task labels without changing command names", () => {
  const original = getLanguage();
  try {
    const names = BUILTIN_COMMANDS.map(c => c.name);
    setLanguage("en");
    assert.match(BUILTIN_COMMANDS.find(c => c.name === "help")!.desc, /arrow keys/);
    assert.equal(TASK_STATUS_LABELS.running, "running");
    assert.equal(commandsByCategory().find(g => g.category === "attivita")?.label, "task list");
    const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
    for (const width of [28, 48, 80, 120]) {
      const lines = buildTerminalStartup({ model: "chatgpt/gpt-6-astra", cwd: "/project", permissions: "auto", width }, theme);
      for (const line of lines) assert.ok(terminalWidth(line) < width);
      assert.match(plainText(lines.join("\n")), /Model/);
    }
    assert.match(plainText(buildTerminalWelcome(100, theme)), /\/model Model.*\/resume Recent chats.*\/help Help/);
    setLanguage("it");
    assert.equal(TASK_STATUS_LABELS.running, "in corso");
    assert.deepEqual(BUILTIN_COMMANDS.map(c => c.name), names);
  } finally { setLanguage(original); }
});

test("system language supports the same regional variants and fallback as the desktop", () => {
  assert.deepEqual(SUPPORTED_LANGUAGES, ["it", "en", "es", "de"]);
  for (const [locale, expected] of [["it_IT.UTF-8", "it"], ["it-CH", "it"], ["es-419", "es"], ["de_DE.UTF-8", "de"], ["fr-FR", "en"], ["C.UTF-8", "en"]]) {
    assert.equal(systemLanguage({ LANG: locale }, { platform: "linux" }), expected);
  }
  assert.equal(systemLanguage({ LC_ALL: "en_US.UTF-8", LANG: "it_IT" }), "en");
  assert.equal(systemLanguage({ LANGUAGE: "fr:es_MX:en" }, { platform: "linux" }), "es");
  assert.equal(systemLanguage({ LANG: "en_US" }, { platform: "win32", readNative: () => ["de-DE"], intlLocale: () => "it-IT" }), "de");
  assert.equal(systemLanguage({}, { platform: "darwin", readNative: () => ["fr-FR", "es-MX"] }), "es");
  assert.equal(systemLanguage({}, { readNative: () => { throw Error(); }, intlLocale: () => "it-CH" }), "it");
  assert.equal(systemLanguage({}, { readNative: () => [], intlLocale: () => { throw Error(); } }), "en");
});

test("saved preference, legacy settings and automatic system selection survive restart", async () => {
  const original = getLanguage();
  const env = { TALOS_CONFIG_DIR: mkdtempSync(join(tmpdir(), "talos-language-")), LC_ALL: "es_MX.UTF-8", TALOS_NO_LOGIN: "1" };
  try {
    await firstRun(env);
    assert.equal(getLanguage(), "es");
    assert.ok(saveLanguagePreference(env, "de"));
    await firstRun(env);
    assert.equal(getLanguage(), "de");
    assert.equal(leggiOnboarding(env).languagePreference, "de");
    assert.ok(saveLanguagePreference(env, "system"));
    assert.equal(initializeLanguage({ ...env, LC_ALL: "it_IT" }), "it");
    assert.equal(initializeLanguage({ ...env, TALOS_LANGUAGE: "en-GB" }), "en");
    salvaOnboarding(env, { lingua: "es" });
    assert.equal(initializeLanguage({ ...env, LC_ALL: "de_DE" }), "es");
  } finally { setLanguage(original); }
});

test("all localized UI messages have Spanish and German translations with intact placeholders", () => {
  assert.equal(TRANSLATIONS.size, TRANSLATION_ROWS.length, "duplicate translation key");
  const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
  for (const [en, es, de] of TRANSLATION_ROWS) {
    for (const text of [es, de]) {
      assert.ok(text.trim());
      assert.deepEqual(placeholders(text), placeholders(en), en);
      assert.doesNotMatch(text, /\uFFFD|Ã|â€/);
    }
  }
  const files = [
    ...readdirSync("src/tui").filter(file => file.endsWith(".ts")).map(file => join("src/tui", file)),
    "src/providers/openrouter-manual-fallback.ts",
    "src/cli.ts",
    "src/core/cli-args.ts",
    "src/core/doctor.ts",
    "src/core/doctor-connectivity.ts",
    "src/core/storage-clean.ts",
  ];
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const walk = (node: ts.Node): void => {
      const localized = ts.isCallExpression(node) && node.expression.getText(source) === "tr"
        || ts.isNewExpression(node) && node.expression.getText(source) === "CliArgumentError";
      if (localized) {
        const english = node.arguments?.[1];
        assert.ok(english && ts.isStringLiteralLike(english), `Use placeholders in ${file}: ${node.getText(source)}`);
        assert.ok(TRANSLATIONS.has(english.text), `Missing translation in ${file}: ${english.text}`);
      }
      ts.forEachChild(node, walk);
    };
    walk(source);
  }
});

test("all four languages translate menus and keep narrow terminal layouts readable", () => {
  const original = getLanguage();
  const names = BUILTIN_COMMANDS.map(command => command.name);
  const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
  try {
    for (const { id } of LINGUE) {
      setLanguage(id);
      assert.deepEqual(Object.keys(TESTI[id]).sort(), Object.keys(TESTI.it).sort());
      assert.deepEqual(BUILTIN_COMMANDS.map(command => command.name), names);
      for (const width of [28, 40, 80, 120]) {
        const lines = buildTerminalStartup({ model: "chatgpt/gpt-6-astra", cwd: "/project", permissions: "auto", width }, theme);
        for (const line of lines) assert.ok(terminalWidth(line) < width, `${id}: ${plainText(line)}`);
      }
    }
    setLanguage("es");
    assert.equal(TASK_STATUS_LABELS.running, "en curso");
    assert.match(BUILTIN_COMMANDS.find(command => command.name === "resume")!.desc, /chats guardados/);
    setLanguage("de");
    assert.equal(TASK_STATUS_LABELS.running, "läuft");
    assert.match(tr("{queued}", "Work interrupted. {queued} messages paused · Alt+Q or /queue to manage.", { queued: 4 }), /4 Nachrichten/);
    assert.ok(consensoAffermativo("sí", "es"));
    assert.ok(consensoAffermativo("JA", "de"));
    assert.equal(consensoAffermativo("yes", "de"), false);
  } finally { setLanguage(original); }
});

test("localized command previews and chat picker fit narrow terminals and retain detail access", () => {
  const original = getLanguage();
  const theme = makeTheme({} as TalosUiConfig, GOBIDGROUP_DARK);
  const output = Array.from({ length: 40 }, (_, i) => `OUTPUT-${i}`).join("\n");
  try {
    for (const language of SUPPORTED_LANGUAGES) {
      setLanguage(language);
      for (const width of [16, 32, 48, 80, 120]) {
        const source = commandPreview("echo " + "valore ".repeat(50), theme, width);
        const result = commandOutput(output, theme, width);
        const mcp = mcpPreview({ type: "tool_call", id: "m", name: "server.tool", input: { query: "valore ".repeat(30) } }, theme, width);
        const mcpResult = mcpOutput(output, false, theme, width);
        const picker = renderSelector({ title: tr("Chat salvate", "Saved chats"), theme, index: 0,
          pageSize: 5, columns: width, query: "", options: [{ label: "Conversazione completa", detail: "40 msg", value: "saved" }] });
        const rows = [...source.lines, ...result, ...mcp, ...mcpResult, ...picker,
          liveResultSummary(output, null, width)];
        for (const row of rows) assert.ok(terminalWidth(row) < width, `${language}/${width}: ${plainText(row)}`);
        assert.ok(result.length <= 3);
        assert.ok(mcpResult.length <= 3);
        assert.match(plainText(result.join("\n")), /\+ 38 /);
        assert.ok(plainText(mcpResult.join("\n")).includes(tr("… Show more", "… Show more")));
        assert.doesNotMatch(plainText(result.join("\n")), /OUTPUT-2\b/);
      }
    }
  } finally { setLanguage(original); }
});
