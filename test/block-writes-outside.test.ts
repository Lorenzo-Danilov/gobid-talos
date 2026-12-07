import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceWriteConsent, blockReadsOutsideWorkspace, blockWritesOutsideWorkspace } from "../src/core/workspace-write-consent.js";

test("con il blocco attivo una scrittura esterna si rifiuta senza chiedere; dentro il workspace passa", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "ws-in-"));
  const outside = mkdtempSync(join(tmpdir(), "ws-out-"));
  let asked = 0;
  const make = (refuse: boolean) => new WorkspaceWriteConsent({
    roots: () => [workspace], check: () => {},
    approve: async () => { asked++; return true; }, grant: async () => {},
    refuseOutside: () => refuse,
  });
  const signal = new AbortController().signal;
  await make(true).ensure(join(workspace, "a.txt"), signal);
  await assert.rejects(make(true).ensure(join(outside, "b.txt"), signal), /bloccata/);
  assert.equal(asked, 0);
  await assert.rejects(make(false).ensure(join(outside, "c.txt"), signal), /non più autorizzato|rileggi/);
  assert.equal(asked, 1);
});

test("la variabile accende il blocco", () => {
  assert.equal(blockWritesOutsideWorkspace({}), false);
  assert.equal(blockWritesOutsideWorkspace({ TALOS_BLOCK_WRITES_OUTSIDE_WORKSPACE: "1" }), true);
});

test("con il blocco delle letture una lettura esterna si rifiuta senza chiedere; dentro il workspace passa", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "ws-in-"));
  const outside = mkdtempSync(join(tmpdir(), "ws-out-"));
  let asked = 0;
  const consent = new WorkspaceWriteConsent({
    mode: "read", roots: () => [workspace], check: () => {},
    approve: async () => { asked++; return true; }, grant: async () => {},
    refuseOutside: () => true,
  });
  const signal = new AbortController().signal;
  await consent.ensure(join(workspace, "a.txt"), signal);
  await assert.rejects(consent.ensure(join(outside, "b.txt"), signal), /Lettura fuori .* bloccata/);
  assert.equal(asked, 0);
  assert.equal(blockReadsOutsideWorkspace({}), false);
  assert.equal(blockReadsOutsideWorkspace({ TALOS_BLOCK_READS_OUTSIDE_WORKSPACE: "on" }), true);
});
