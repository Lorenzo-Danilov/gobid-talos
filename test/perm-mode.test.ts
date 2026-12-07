import { test } from "node:test";
import assert from "node:assert/strict";
import { autoApproves, nextPermMode, permModeLabel, renderComposerMode, renderModeHint } from "../src/tui/perm-mode.js";
import type { TuiTheme } from "../src/tui/branding.js";

const plain = new Proxy({}, { get: () => (s: string) => s }) as unknown as TuiTheme;

test("perm-mode: il ciclo Shift+Tab e' normal -> acceptEdits -> plan -> auto -> dontAsk -> bypass -> normal", () => {
  assert.equal(nextPermMode("normal"), "acceptEdits");
  assert.equal(nextPermMode("acceptEdits"), "plan");
  assert.equal(nextPermMode("plan"), "auto");
  assert.equal(nextPermMode("auto"), "dontAsk");
  assert.equal(nextPermMode("dontAsk"), "bypassPermissions");
  assert.equal(nextPermMode("bypassPermissions"), "normal");
});


test("perm-mode: normal non approva nulla", () => {
  for (const a of ["bash", "write_file", "edit_file", "image_generate"]) {
    assert.equal(autoApproves("normal", a), false);
  }
});

test("perm-mode: acceptEdits approva solo le modifiche ai file", () => {
  assert.equal(autoApproves("acceptEdits", "write_file"), true);
  assert.equal(autoApproves("acceptEdits", "edit_file"), true);
  assert.equal(autoApproves("acceptEdits", "bash"), false);
  assert.equal(autoApproves("acceptEdits", "run_program"), false);
  assert.equal(autoApproves("acceptEdits", "image_generate"), false);
});

test("perm-mode: solo bypass approva tutto senza revisore", () => {
  for (const a of ["bash", "run_program", "write_file", "edit_file", "image_generate", "qualsiasi"]) {
    assert.equal(autoApproves("auto", a), false);
    assert.equal(autoApproves("bypassPermissions", a), true);
  }
});

test("perm-mode: il hint e' vuoto in normale e compatto negli altri", () => {
  assert.equal(renderModeHint("normal", plain), "");
  assert.match(renderModeHint("acceptEdits", plain), />/);
  assert.match(renderModeHint("acceptEdits", plain), /modifiche/);
  assert.match(renderModeHint("auto", plain), />/);
  assert.match(renderModeHint("auto", plain), /auto/);
  assert.match(renderModeHint("acceptEdits", plain), /shift\+tab/i);
});


test("perm-mode: etichette leggibili", () => {
  assert.equal(permModeLabel("normal"), "normale");
  assert.equal(permModeLabel("acceptEdits"), "accetta modifiche");
  assert.equal(permModeLabel("auto"), "auto con revisore");
});


test("perm-mode: badge del composer distingue chiaramente le sei modalita'", () => {
  assert.match(renderComposerMode("normal", plain), /ASK/);
  assert.match(renderComposerMode("acceptEdits", plain), /EDIT/);
  assert.match(renderComposerMode("auto", plain), /AUTO/);
  assert.match(renderComposerMode("plan", plain), /PLAN/);
  assert.match(renderComposerMode("dontAsk", plain), /DENY/);
  assert.match(renderComposerMode("bypassPermissions", plain), /BYPASS/);
});
