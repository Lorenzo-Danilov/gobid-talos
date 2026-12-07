import { test } from "node:test";
import assert from "node:assert/strict";
import { createSerialReadlineQueue } from "../src/tui/repl.js";

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

test("readline queue: serializza le righe e mostra un solo prompt per turno", async () => {
  const firstStarted = deferred();
  const releaseFirst = deferred();
  const started: string[] = [];
  let active = 0;
  let maxActive = 0;
  let prompts = 0;

  const queue = createSerialReadlineQueue({
    processLine: async (raw) => {
      started.push(raw);
      active += 1;
      maxActive = Math.max(maxActive, active);
      if (raw === "prima") {
        firstStarted.resolve();
        await releaseFirst.promise;
      }
      active -= 1;
    },
    prompt: () => { prompts += 1; },
    requestClose: () => assert.fail("non deve chiudere"),
  });

  const first = queue.enqueue("prima");
  const second = queue.enqueue("seconda");
  await firstStarted.promise;
  assert.deepEqual(started, ["prima"], "la seconda riga resta in attesa");

  releaseFirst.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(started, ["prima", "seconda"]);
  assert.equal(maxActive, 1);
  assert.equal(prompts, 2);
});

test("readline queue: un errore non avvelena la coda", async () => {
  const processed: string[] = [];
  const errors: string[] = [];
  let prompts = 0;
  const queue = createSerialReadlineQueue({
    processLine: async (raw) => {
      processed.push(raw);
      if (raw === "rotta") throw new Error("boom");
    },
    prompt: () => { prompts += 1; },
    requestClose: () => assert.fail("non deve chiudere"),
    onError: (error) => errors.push((error as Error).message),
  });

  await Promise.all([queue.enqueue("rotta"), queue.enqueue("valida")]);
  assert.deepEqual(processed, ["rotta", "valida"]);
  assert.deepEqual(errors, ["boom"]);
  assert.equal(prompts, 2, "anche dopo un errore il fallback torna al prompt");
});

test("readline queue: quit chiude una volta, senza prompt o turni successivi", async () => {
  const processed: string[] = [];
  let prompts = 0;
  let closes = 0;
  const queue = createSerialReadlineQueue({
    processLine: async (raw) => {
      processed.push(raw);
      return raw === "/quit" ? "quit" : undefined;
    },
    prompt: () => { prompts += 1; },
    requestClose: () => { closes += 1; },
  });

  await Promise.all([queue.enqueue("/quit"), queue.enqueue("non-eseguire")]);
  await queue.enqueue("neppure-questa");
  assert.deepEqual(processed, ["/quit"]);
  assert.equal(closes, 1);
  assert.equal(prompts, 0);
});

test("readline queue: close abortisce il turno attivo e scarta quelli pendenti", async () => {
  const activeStarted = deferred();
  const processed: string[] = [];
  const errors: unknown[] = [];
  let prompts = 0;
  let abortCleanup = 0;
  let closeRequests = 0;
  const queue = createSerialReadlineQueue({
    processLine: (raw, signal) => new Promise<void>((_resolve, reject) => {
      processed.push(raw);
      activeStarted.resolve();
      signal.addEventListener("abort", () => reject(new Error("abort atteso")), { once: true });
    }),
    prompt: () => { prompts += 1; },
    requestClose: () => { closeRequests += 1; },
    onError: (error) => errors.push(error),
    installAbort: () => () => { abortCleanup += 1; },
  });

  const active = queue.enqueue("attiva");
  const pending = queue.enqueue("pendente");
  await activeStarted.promise;
  queue.close();
  await Promise.all([active, pending, queue.idle()]);

  assert.deepEqual(processed, ["attiva"]);
  assert.equal(prompts, 0);
  assert.equal(closeRequests, 0, "close esterno non richiede una seconda close");
  assert.equal(abortCleanup, 1);
  assert.deepEqual(errors, [], "l'abort di close e' intenzionale");
});

test("coda: mentre una riga lavora, le altre possono entrare nel giro in corso", async () => {
  const processed: string[] = [];
  const delivered: string[] = [];
  let release: (() => void) | null = null;
  const queue = createSerialReadlineQueue({
    processLine: async (raw) => {
      processed.push(raw);
      if (raw === "primo") await new Promise<void>((resolve) => { release = resolve; });
    },
    prompt: () => {},
    requestClose: () => {},
    deliverToActive: (raw) => {
      if (raw.startsWith("/")) return false;
      delivered.push(raw);
      return true;
    },
  });

  const first = queue.enqueue("primo");
  await new Promise((resolve) => setTimeout(resolve, 5));
  void queue.enqueue("correzione al volo");
  void queue.enqueue("/model");
  release?.();
  await first;
  await queue.idle();

  assert.deepEqual(delivered, ["correzione al volo"], "il messaggio entra nel giro senza aspettare");
  assert.deepEqual(processed, ["primo", "/model"], "il comando invece aspetta il suo turno");
});

test("coda: senza turno in corso nulla viene consegnato, si esegue in ordine", async () => {
  const processed: string[] = [];
  let deliveries = 0;
  const queue = createSerialReadlineQueue({
    processLine: async (raw) => { processed.push(raw); },
    prompt: () => {},
    requestClose: () => {},
    deliverToActive: () => { deliveries += 1; return true; },
  });

  await queue.enqueue("uno");
  await queue.enqueue("due");
  await queue.idle();

  assert.deepEqual(processed, ["uno", "due"]);
  assert.equal(deliveries, 0, "a riposo non c'e' nessun giro da alimentare");
});
