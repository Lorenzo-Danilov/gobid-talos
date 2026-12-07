import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_COLLAPSE,
  PasteRegistry,
  countLines,
  describePastedBlock,
  findPasteRefs,
  firstMeaningfulLine,
  pasteTokenSpanAt,
  shouldCollapsePaste,
} from "../src/tui/paste-collapse.js";

const LONG = Array.from({ length: 127 }, (_, i) => `riga ${i + 1}`).join("\n");

test("soglia: si collassa quello che romperebbe la riga di input, non due righe", () => {
  assert.equal(shouldCollapsePaste("una riga"), false);
  assert.equal(shouldCollapsePaste("a\nb\nc"), false);
  assert.equal(shouldCollapsePaste("a\nb\nc\nd\ne\nf"), true, "sei righe bastano");
  assert.equal(shouldCollapsePaste("x".repeat(DEFAULT_COLLAPSE.minChars)), true, "o un blocco lungo su una riga");
  assert.equal(shouldCollapsePaste(""), false);
  assert.equal(countLines(""), 0);
  assert.equal(countLines("a\nb"), 2);
});

test("registro: l'incollo diventa un riferimento compatto con quel che serve al badge", () => {
  const registry = new PasteRegistry();
  const block = registry.add(LONG);

  assert.equal(block.ref, `[Text #1 · ${LONG.length} caratteri]`);
  assert.equal(block.lines, 127);
  assert.equal(block.chars, LONG.length);
  assert.equal(block.preview, "riga 1");
  assert.equal(describePastedBlock(block), `${block.ref} · 127 righe · riga 1`);
  assert.equal(registry.size, 1);

  const second = registry.add("altro\nblocco\nincollato\ncon\nsei\nrighe");
  assert.equal(second.ref, `[Text #2 · ${second.text.length} caratteri]`, "i riferimenti sono progressivi e non si riusano");
});

test("espansione: la chat vede il riferimento, il modello riceve il testo intero", () => {
  const registry = new PasteRegistry();
  const block = registry.add(LONG);
  const typed = `analizza questo txt #${block.index} e dimmi cosa non va`;

  const expanded = registry.expand(typed);
  assert.match(expanded, /^analizza questo riga 1\n/);
  assert.match(expanded, /riga 127 e dimmi cosa non va$/);
  assert.doesNotMatch(expanded, /txt #1/, "il token sparisce solo al momento dell'invio");
});

test("espansione: un riferimento sconosciuto resta testo dell'utente", () => {
  const registry = new PasteRegistry();
  registry.add(LONG);
  assert.equal(registry.expand("vedi txt #9 e txt #1".replace("txt #1", "")).includes("txt #9"), true);
  assert.equal(new PasteRegistry().expand("txt #1 senza registro"), "txt #1 senza registro");
});

test("riferimenti: si riconoscono nel buffer, in ordine e senza duplicati", () => {
  assert.deepEqual(findPasteRefs("txt #2 poi txt #1 e ancora txt #2"), [2, 1]);
  assert.deepEqual(findPasteRefs("TXT#3 con spazi opzionali"), [3]);
  assert.deepEqual(findPasteRefs("niente qui"), []);

  const registry = new PasteRegistry();
  const first = registry.add(LONG);
  const second = registry.add(LONG);
  assert.deepEqual(
    registry.refsIn(`${second.ref} prima, ${first.ref} dopo, ${second.ref} di nuovo`).map((b) => b.ref),
    [second.ref, first.ref],
  );
  assert.deepEqual(registry.refsIn("txt #7").map((b) => b.ref), [], "solo i riferimenti risolvibili");
});

test("backspace: il riferimento si scollega per intero, non un carattere alla volta", () => {
  const buffer = "prima txt #12 dopo";
  const span = pasteTokenSpanAt(buffer, buffer.indexOf(" dopo"));
  assert.deepEqual(span, { start: 6, end: 13 });
  assert.equal(buffer.slice(span.start, span.end), "txt #12");
  assert.equal(pasteTokenSpanAt(buffer, 2), null, "fuori dal token non si tocca nulla");
});

test("reset: dopo una sessione nuova i riferimenti non significano piu' niente", () => {
  const registry = new PasteRegistry();
  registry.add(LONG);
  registry.reset();
  assert.equal(registry.size, 0);
  assert.equal(registry.expand("txt #1"), "txt #1");
  assert.equal(registry.add("x\ny\nz\nk\nw\nq").ref, "[Text #1 · 11 caratteri]", "la numerazione riparte");
});

test("anteprima: salta le righe vuote e non sborda", () => {
  assert.equal(firstMeaningfulLine("\n\n   \nprima utile\naltro"), "prima utile");
  assert.equal(firstMeaningfulLine(""), "");
  const long = firstMeaningfulLine("x".repeat(200), 20);
  assert.equal(long.length, 20);
  assert.match(long, /…$/);
});

test("bracketed text references count Unicode characters, expand losslessly and delete as a unit", () => {
  const registry = new PasteRegistry();
  const text = "caffè \u{1f642}\nseconda riga";
  const block = registry.add(text);
  assert.equal(block.chars, Array.from(text).length);
  assert.equal(block.ref, `[Text #1 · ${Array.from(text).length} caratteri]`);
  assert.equal(registry.expand(`leggi ${block.ref} ora`), `leggi ${text} ora`);
  assert.equal(registry.expand("[Text #1 · 1 characters]"), text, "the registry owns the original content");
  const buffer = `prima ${block.ref} dopo`;
  for (let cursor = 7; cursor <= 6 + block.ref.length; cursor++) {
    assert.deepEqual(pasteTokenSpanAt(buffer, cursor), { start: 6, end: 6 + block.ref.length });
  }
});
