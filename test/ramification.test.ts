import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createRoadmap,
  addBranch,
  addNode,
  frontier,
  startNode,
  submitNode,
  consultOnNode,
  judgeNode,
  proposeMutation,
  resolveProposal,
  mutateFuture,
  postAcrossNodes,
  crosstalkFor,
  renderCrosstalk,
  progress,
  type Roadmap,
  type Outcome,
} from "../src/gobidgroup/ramification.js";

function apri(): Roadmap {
  let r = createRoadmap({
    goal: "Portare la piattaforma al primo cliente pagante",
    acceptance: ["funziona in produzione", "test verdi", "un cliente ci paga"],
    founders: ["lorenzo"],
    at: 1000,
  });
  r = ok(addBranch(r, { id: "prodotto", owner: "lorenzo", vision: "un flusso che un cliente completa da solo", at: 1000 }));
  r = ok(addBranch(r, { id: "infra", owner: "ada", vision: "deploy ripetibile e osservabile", at: 1000 }));
  return r;
}

function ok(outcome: Outcome): Roadmap {
  assert.equal(outcome.ok, true, outcome.ok ? "" : outcome.reason);
  return outcome.roadmap;
}

function ko(outcome: Outcome): string {
  assert.equal(outcome.ok, false, "l'operazione doveva essere rifiutata");
  return outcome.ok ? "" : outcome.reason;
}

test("un nodo si sblocca solo quando il prerequisito e' APPROVATO, non quando e' finito", () => {
  let r = apri();
  r = ok(addNode(r, { id: "N01", branch: "prodotto", title: "onboarding", mandate: "registrazione e primo accesso", by: "lorenzo", at: 1001 }));
  r = ok(addNode(r, { id: "N02", branch: "prodotto", title: "pagamento", mandate: "checkout con carta", after: ["N01"], by: "lorenzo", at: 1002 }));

  assert.deepEqual(frontier(r).map((n) => n.id), ["N01"], "solo il primo e' prendibile");
  assert.equal(r.nodes["N02"]?.state, "locked");

  r = ok(startNode(r, { id: "N01", sessionId: "sess-a", by: "lorenzo", at: 1003 }));
  r = ok(submitNode(r, {
    id: "N01",
    transaction: { artifact: "src/onboarding", tests: ["e2e onboarding"], evidence: ["registrazione completata a mano"], commit: "abc123", at: 1004 },
    by: "lorenzo",
    at: 1004,
  }));

  assert.equal(r.nodes["N01"]?.state, "review");
  assert.equal(r.nodes["N02"]?.state, "locked");
  assert.equal(ko(startNode(r, { id: "N02", sessionId: "sess-b", by: "lorenzo", at: 1005 })), "nodo bloccato: prima serve N01");

  r = ok(judgeNode(r, { id: "N01", decision: "pass", reason: "regge", by: "lorenzo", at: 1006 }));
  assert.equal(r.nodes["N01"]?.state, "committed");
  assert.equal(r.nodes["N02"]?.state, "ready", "il figlio si sblocca solo ora");
});

test("una consegna senza prove non e' una consegna", () => {
  let r = apri();
  r = ok(addNode(r, { id: "N01", branch: "infra", title: "deploy", mandate: "pipeline di rilascio", by: "ada", at: 1001 }));
  r = ok(startNode(r, { id: "N01", sessionId: "s1", by: "ada", at: 1002 }));

  assert.match(
    ko(submitNode(r, { id: "N01", transaction: { artifact: "", tests: [], evidence: ["ok"], commit: "", at: 1 }, by: "ada", at: 1003 })),
    /senza artefatto/,
  );
  assert.match(
    ko(submitNode(r, { id: "N01", transaction: { artifact: "ci.yml", tests: [], evidence: [], commit: "", at: 1 }, by: "ada", at: 1003 })),
    /senza prove/,
  );
});

test("il ramo lo giudica chi lo possiede, e rimandare indietro richiede ragioni", () => {
  let r = apri();
  r = ok(addNode(r, { id: "N01", branch: "infra", title: "deploy", mandate: "pipeline", by: "ada", at: 1001 }));
  r = ok(startNode(r, { id: "N01", sessionId: "s1", by: "ada", at: 1002 }));
  r = ok(submitNode(r, {
    id: "N01",
    transaction: { artifact: "ci.yml", tests: ["build"], evidence: ["pipeline verde"], commit: "d1", at: 1003 },
    by: "ada",
    at: 1003,
  }));

  assert.match(ko(judgeNode(r, { id: "N01", decision: "pass", reason: "", by: "bruno", at: 1004 })), /lo giudica ada/);
  assert.match(ko(judgeNode(r, { id: "N01", decision: "return", reason: "", by: "ada", at: 1004 })), /senza ragioni/);

  const daFondatore = judgeNode(r, { id: "N01", decision: "pass", reason: "va bene", by: "lorenzo", at: 1004 });
  assert.equal(daFondatore.ok, true);

  r = ok(judgeNode(r, { id: "N01", decision: "return", reason: "manca il rollback", by: "ada", at: 1005 }));
  assert.equal(r.nodes["N01"]?.state, "returned");
  assert.equal(r.nodes["N01"]?.returns, 1);
  assert.deepEqual(frontier(r).map((n) => n.id), ["N01"], "torna prendibile, non sparisce");
});

test("il capo ramo consulta prima di decidere, e il verdetto lo ricorda", () => {
  let r = apri();
  r = ok(addNode(r, { id: "N01", branch: "prodotto", title: "onboarding", mandate: "flusso", by: "lorenzo", at: 1001 }));
  r = ok(startNode(r, { id: "N01", sessionId: "s1", by: "lorenzo", at: 1002 }));
  r = ok(submitNode(r, {
    id: "N01",
    transaction: { artifact: "src/onboarding", tests: [], evidence: ["provato a mano"], commit: "", at: 1003 },
    by: "lorenzo",
    at: 1003,
  }));

  r = ok(consultOnNode(r, { id: "N01", who: "ada", question: "questo flusso regge il deploy blu/verde?", by: "lorenzo", at: 1004 }));
  assert.equal(r.log.at(-1)?.kind, "node.consulted");
  assert.equal(r.log.at(-1)?.subject, "N01->ada");

  r = ok(judgeNode(r, { id: "N01", decision: "pass", reason: "ada conferma", by: "lorenzo", consulted: ["ada"], at: 1005 }));
  assert.deepEqual(r.nodes["N01"]?.verdict?.consulted, ["ada"]);
});

test("chi esegue PROPONE la riscrittura, il team fondatore la applica", () => {
  let r = apri();
  r = ok(addNode(r, { id: "N01", branch: "infra", title: "deploy", mandate: "pipeline", by: "ada", at: 1001 }));
  r = ok(addNode(r, { id: "N02", branch: "infra", title: "monitoraggio", mandate: "metriche", after: ["N01"], by: "ada", at: 1002 }));

  const proposta = {
    id: "P1",
    branch: "infra",
    reason: "il provider non espone metriche push: il monitoraggio va invertito",
    mutation: {
      retarget: [{ id: "N02", mandate: "metriche in pull con scraping" }],
      add: [{ id: "N03", branch: "infra", title: "esportatore", mandate: "esporre /metrics", after: ["N01"] }],
    },
  };

  r = ok(proposeMutation(r, { ...proposta, by: "ada", at: 1003 }));
  assert.equal(r.proposals[0]?.state, "pending");
  assert.equal(r.nodes["N02"]?.mandate, "metriche", "finche' e' una proposta il piano non cambia");
  assert.equal(r.nodes["N03"], undefined);

  assert.match(ko(resolveProposal(r, { id: "P1", accept: true, reason: "faccio io", by: "ada", at: 1004 })), /team che ha aperto/);

  r = ok(resolveProposal(r, { id: "P1", accept: true, reason: "ha ragione", by: "lorenzo", at: 1005 }));
  assert.equal(r.proposals[0]?.state, "accepted");
  assert.equal(r.nodes["N02"]?.mandate, "metriche in pull con scraping");
  assert.equal(r.nodes["N03"]?.state, "locked", "il nodo nuovo aspetta N01 come dichiarato");
  assert.equal(r.log.at(-1)?.kind, "future.mutated");
});

test("una proposta inapplicabile viene respinta subito, non dopo l'approvazione", () => {
  let r = apri();
  r = ok(addNode(r, { id: "N01", branch: "infra", title: "deploy", mandate: "pipeline", by: "ada", at: 1001 }));
  const esito = proposeMutation(r, {
    id: "P1",
    branch: "infra",
    reason: "serve un nodo prima",
    mutation: { add: [{ id: "N09", branch: "infra", title: "x", mandate: "y", after: ["N77"] }] },
    by: "ada",
    at: 1002,
  });
  assert.match(ko(esito), /non applicabile.*N77/);
  assert.equal(esito.roadmap.proposals.length, 0);
});

test("il passato approvato non si tocca", () => {
  let r = apri();
  r = ok(addNode(r, { id: "N01", branch: "prodotto", title: "onboarding", mandate: "flusso", by: "lorenzo", at: 1001 }));
  r = ok(startNode(r, { id: "N01", sessionId: "s1", by: "lorenzo", at: 1002 }));
  r = ok(submitNode(r, {
    id: "N01",
    transaction: { artifact: "src/onboarding", tests: ["e2e"], evidence: ["ok"], commit: "c1", at: 1003 },
    by: "lorenzo",
    at: 1003,
  }));
  r = ok(judgeNode(r, { id: "N01", decision: "pass", reason: "regge", by: "lorenzo", at: 1004 }));

  assert.match(
    ko(mutateFuture(r, { mutation: { drop: ["N01"] }, by: "lorenzo", reason: "ripensamento", at: 1005 })),
    /gia' approvato/,
  );
  assert.match(
    ko(mutateFuture(r, { mutation: { retarget: [{ id: "N01", mandate: "altro" }] }, by: "lorenzo", reason: "ripensamento", at: 1005 })),
    /gia' approvato/,
  );
});

test("una mutazione che chiude un anello viene rifiutata prima di bloccare il piano", () => {
  let r = apri();
  r = ok(addNode(r, { id: "N01", branch: "prodotto", title: "a", mandate: "a", by: "lorenzo", at: 1001 }));
  r = ok(addNode(r, { id: "N02", branch: "prodotto", title: "b", mandate: "b", after: ["N01"], by: "lorenzo", at: 1002 }));
  const esito = mutateFuture(r, {
    mutation: { retarget: [{ id: "N01", after: ["N02"] }] },
    by: "lorenzo",
    reason: "inversione",
    at: 1003,
  });
  assert.match(ko(esito), /anello/);
});

test("togliere un nodo da cui altri dipendono viene rifiutato", () => {
  let r = apri();
  r = ok(addNode(r, { id: "N01", branch: "prodotto", title: "a", mandate: "a", by: "lorenzo", at: 1001 }));
  r = ok(addNode(r, { id: "N02", branch: "prodotto", title: "b", mandate: "b", after: ["N01"], by: "lorenzo", at: 1002 }));
  assert.match(
    ko(mutateFuture(r, { mutation: { drop: ["N01"] }, by: "lorenzo", reason: "non serve", at: 1003 })),
    /sblocca N02/,
  );
});

test("i rami avanzano in parallelo e la frontiera dice dove riprendere", () => {
  let r = apri();
  r = ok(addNode(r, { id: "N01", branch: "prodotto", title: "onboarding", mandate: "flusso", by: "lorenzo", at: 1001 }));
  r = ok(addNode(r, { id: "N02", branch: "prodotto", title: "pagamento", mandate: "checkout", after: ["N01"], by: "lorenzo", at: 1002 }));
  r = ok(addNode(r, { id: "N10", branch: "infra", title: "deploy", mandate: "pipeline", by: "ada", at: 1003 }));

  assert.deepEqual(frontier(r).map((n) => n.id), ["N01", "N10"]);

  r = ok(startNode(r, { id: "N10", sessionId: "s-infra", by: "ada", at: 1004 }));
  r = ok(submitNode(r, {
    id: "N10",
    transaction: { artifact: "ci.yml", tests: ["build"], evidence: ["verde"], commit: "d1", at: 1005 },
    by: "ada",
    at: 1005,
  }));
  r = ok(judgeNode(r, { id: "N10", decision: "pass", reason: "ok", by: "ada", at: 1006 }));

  const stato = progress(r);
  const infra = stato.find((s) => s.branch === "infra");
  const prodotto = stato.find((s) => s.branch === "prodotto");
  assert.equal(infra?.committed, 1);
  assert.equal(infra?.total, 1);
  assert.equal(prodotto?.current, "N01", "il ramo prodotto e' fermo al suo primo nodo");
  assert.deepEqual(prodotto?.blocked, ["N02"]);
});

test("un nodo e' una sessione: senza id di sessione non parte", () => {
  let r = apri();
  r = ok(addNode(r, { id: "N01", branch: "prodotto", title: "a", mandate: "a", by: "lorenzo", at: 1001 }));
  assert.match(ko(startNode(r, { id: "N01", sessionId: "", by: "lorenzo", at: 1002 })), /id della sessione/);
});

test("ogni decisione lascia una traccia, anche i rifiuti", () => {
  let r = apri();
  const prima = r.log.length;
  const esito = addNode(r, { id: "N01", branch: "inesistente", title: "a", mandate: "a", by: "lorenzo", at: 1001 });
  assert.equal(esito.ok, false);
  assert.equal(esito.roadmap.log.length, prima + 1);
  assert.equal(esito.roadmap.log.at(-1)?.kind, "refused");
});

test("due nodi di sessioni diverse si parlano, e si vede che sono altre sessioni", () => {
  let r = apri();
  r = ok(addNode(r, { id: "N01", branch: "prodotto", title: "onboarding", mandate: "flusso", by: "lorenzo", at: 1001 }));
  r = ok(addNode(r, { id: "N10", branch: "infra", title: "deploy", mandate: "pipeline", by: "ada", at: 1002 }));
  r = ok(startNode(r, { id: "N01", sessionId: "sess-prodotto", by: "lorenzo", at: 1003 }));
  r = ok(startNode(r, { id: "N10", sessionId: "sess-infra", by: "ada", at: 1004 }));

  r = ok(postAcrossNodes(r, {
    fromNode: "N10",
    who: "ada",
    to: "N01",
    text: "il deploy blu/verde non regge sessioni sticky: l'onboarding non puo' assumerle",
    at: 1005,
  }));

  const arrivati = crosstalkFor(r, { node: "N01" });
  assert.equal(arrivati.length, 1);
  assert.equal(arrivati[0]?.from.session, "sess-infra");
  assert.equal(arrivati[0]?.from.branch, "infra");

  const riga = renderCrosstalk(arrivati[0]!);
  assert.match(riga, /^\[altra sessione\] ada · nodo N10 · ramo infra · sessione sess-infra -> N01:/);

  assert.equal(crosstalkFor(r, { node: "N10" }).length, 0);
  assert.equal(crosstalkFor(r, { node: "N01" }).length, 1);
  assert.equal(crosstalkFor(r, { node: "N01", since: 1 }).length, 0);
});

test("un broadcast raggiunge gli altri nodi, un messaggio a un ramo solo quel ramo", () => {
  let r = apri();
  r = ok(addNode(r, { id: "N01", branch: "prodotto", title: "a", mandate: "a", by: "lorenzo", at: 1001 }));
  r = ok(addNode(r, { id: "N02", branch: "prodotto", title: "b", mandate: "b", by: "lorenzo", at: 1002 }));
  r = ok(addNode(r, { id: "N10", branch: "infra", title: "c", mandate: "c", by: "ada", at: 1003 }));
  for (const [id, sess] of [["N01", "s1"], ["N02", "s2"], ["N10", "s3"]] as const) {
    r = ok(startNode(r, { id, sessionId: sess, by: "x", at: 1004 }));
  }

  r = ok(postAcrossNodes(r, { fromNode: "N10", who: "ada", text: "fermo tutto per dieci minuti", at: 1005 }));
  assert.equal(crosstalkFor(r, { node: "N01" }).length, 1, "broadcast: arriva");
  assert.equal(crosstalkFor(r, { node: "N02" }).length, 1, "broadcast: arriva");

  r = ok(postAcrossNodes(r, { fromNode: "N10", who: "ada", to: "prodotto", text: "riguarda il vostro ramo", at: 1006 }));
  assert.equal(crosstalkFor(r, { node: "N01", since: 1 }).length, 1, "al ramo: arriva a chi ne fa parte");
  assert.equal(crosstalkFor(r, { node: "N02", since: 1 }).length, 1);
});

test("un nodo senza sessione non ha voce sul canale", () => {
  let r = apri();
  r = ok(addNode(r, { id: "N01", branch: "prodotto", title: "a", mandate: "a", by: "lorenzo", at: 1001 }));
  r = ok(addNode(r, { id: "N10", branch: "infra", title: "c", mandate: "c", by: "ada", at: 1002 }));
  assert.match(
    ko(postAcrossNodes(r, { fromNode: "N10", who: "ada", to: "N01", text: "ciao", at: 1003 })),
    /non e' stato preso da nessuna sessione/,
  );
  r = ok(startNode(r, { id: "N10", sessionId: "s3", by: "ada", at: 1004 }));
  assert.match(
    ko(postAcrossNodes(r, { fromNode: "N10", who: "ada", to: "N77", text: "ciao", at: 1005 })),
    /destinatario sconosciuto: N77/,
  );
  assert.match(
    ko(postAcrossNodes(r, { fromNode: "N10", who: "ada", to: "N10", text: "ciao", at: 1005 })),
    /non scrive a se stesso/,
  );
});
