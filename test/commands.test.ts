import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUILTIN_COMMANDS,
  builtinNames,
  commandsByCategory,
  levenshtein,
  suggestCommands,
  CATEGORY_ORDER,
  CATEGORY_LABELS,
  slashCommandSuggestions,
  visibleBuiltinNames,
} from "../src/tui/commands.js";
import { outputEntry } from "../src/tui/command-output-registry.js";
import { liveCommandAllowed } from "../src/tui/live-command.js";

test("collab is canonical and old collaborator commands resolve without duplicate suggestions", () => {
  for (const alias of ["collab", "collaboratori", "kingdoms", "warm"]) {
    assert.equal(outputEntry(alias)?.name, "collab");
    assert.deepEqual(slashCommandSuggestions(builtinNames(), `/${alias}`).map(command => command.name), ["collab"]);
    assert.equal(liveCommandAllowed(`/${alias}`), true);
    assert.equal(liveCommandAllowed(`/${alias} nuova attività`), false);
  }
});

test("shell is canonical everywhere while bg remains a compatible hidden alias", () => {
  assert.ok(BUILTIN_COMMANDS.some(command => command.name === "shell"));
  assert.ok(!BUILTIN_COMMANDS.some(command => command.name === "bg"));
  assert.equal(outputEntry("bg")?.name, "shell");
  assert.equal(outputEntry("shell")?.mechanism, "panel");
  assert.deepEqual(slashCommandSuggestions(builtinNames(), "/bg").map(command => command.name), ["shell"]);
  assert.equal(liveCommandAllowed("/shell shell1"), true);
  assert.equal(liveCommandAllowed("/bg bg1"), true);
});

test("slash suggestions show canonical commands once while accepting alias prefixes", () => {
  for (const query of ["/mem", "/memory", "/memoria", "/MEM"]) {
    const suggestions = slashCommandSuggestions(builtinNames(), query);
    assert.deepEqual(suggestions.map(item => item.name), ["memory"]);
  }
  const all = slashCommandSuggestions(builtinNames(), "/");
  assert.equal(new Set(all.map(item => item.name)).size, all.length);
  const extensions = slashCommandSuggestions(["memory", "memoria", "memo-one", "memo-two"], "/mem", () => "same description");
  assert.deepEqual(extensions.map(item => item.name), ["memory", "memo-one", "memo-two"]);
});

test("BUILTIN_COMMANDS: ogni comando ha categoria valida", () => {
  for (const c of BUILTIN_COMMANDS) {
    assert.ok(c.name.length > 0, "nome non vuoto");
    assert.ok(CATEGORY_ORDER.includes(c.category), `categoria valida: ${c.category}`);
    assert.ok(CATEGORY_LABELS[c.category], "etichetta presente");
  }
});

test("builtinNames: include nomi e alias, senza duplicati interni", () => {
  const names = builtinNames();
  assert.ok(names.includes("help"));
  assert.ok(names.includes("kingdoms"));
  assert.ok(names.includes("warm"), "alias di kingdoms");
  assert.ok(names.includes("exit"), "alias di quit");
  assert.ok(names.includes("piano"), "nome comprensibile del piano di lavoro");
  assert.ok(names.includes("castello"), "alias storico del piano");
});

test("commandsByCategory: rispetta l'ordine e copre tutti i comandi", () => {
  const groups = commandsByCategory();
  const order = groups.map((g) => g.category);
  const expected = CATEGORY_ORDER.filter((cat) => BUILTIN_COMMANDS.some((c) => c.category === cat));
  assert.deepEqual(order, expected);
  const flat = groups.flatMap((g) => g.commands.map((c) => c.name));
  assert.equal(flat.length, BUILTIN_COMMANDS.length);
  assert.equal(new Set(flat).size, BUILTIN_COMMANDS.length);
});

test("levenshtein: distanze note", () => {
  assert.equal(levenshtein("model", "model"), 0);
  assert.equal(levenshtein("modl", "model"), 1);
  assert.equal(levenshtein("", "abc"), 3);
  assert.equal(levenshtein("kitten", "sitting"), 3);
});

test("suggestCommands: trova il comando piu' vicino", () => {
  const names = builtinNames();
  assert.deepEqual(suggestCommands("modl", names).slice(0, 1), ["model"]);
  assert.ok(suggestCommands("kingdom", names).includes("kingdoms"));
  assert.ok(suggestCommands("hlp", names).includes("help"));
});

test("suggestCommands: prefisso e' match forte", () => {
  const names = builtinNames();
  const out = suggestCommands("mod", names);
  assert.ok(out.includes("model"));
});

test("suggestCommands: input totalmente diverso non suggerisce nulla", () => {
  const names = builtinNames();
  assert.deepEqual(suggestCommands("zxqwvk", names), []);
});

test("suggestCommands: input vuoto -> nessun suggerimento", () => {
  assert.deepEqual(suggestCommands("", builtinNames()), []);
});

test("suggestCommands: limita al massimo richiesto", () => {
  const names = builtinNames();
  assert.ok(suggestCommands("e", names, 2).length <= 2);
});

test("obsolete workflow toggle is absent from slash commands", () => {
  assert.ok(!builtinNames().includes("gobidgroup"));
});

test("settings opens configuration through an alias without duplicate suggestions", () => {
  assert.ok(builtinNames().includes("settings"));
  assert.ok(BUILTIN_COMMANDS.find(command => command.name === "config")?.aliases?.includes("settings"));
  assert.deepEqual(slashCommandSuggestions(builtinNames(), "/sett").map(item => item.name), ["config"]);
});
