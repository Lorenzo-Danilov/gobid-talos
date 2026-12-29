export type NodeState =
  | "locked"
  | "ready"
  | "running"
  | "review"
  | "committed"
  | "returned";

export type Decision = "pass" | "return" | "replan";

export interface NodeTransaction {
  readonly artifact: string;
  readonly tests: readonly string[];
  readonly evidence: readonly string[];
  readonly commit: string;
  readonly at: number;
}

export interface Verdict {
  readonly decision: Decision;
  readonly by: string;
  readonly reason: string;
  readonly consulted?: readonly string[];
  readonly at: number;
}

export interface Proposal {
  readonly id: string;
  readonly by: string;
  readonly branch: string;
  readonly reason: string;
  readonly mutation: Mutation;
  readonly state: "pending" | "accepted" | "rejected";
  readonly at: number;
}

export interface RamNode {
  readonly id: string;
  readonly branch: string;
  readonly title: string;
  readonly mandate: string;
  readonly acceptance: readonly string[];
  readonly after: readonly string[];
  readonly state: NodeState;
  readonly sessionId?: string;
  readonly transaction?: NodeTransaction;
  readonly verdict?: Verdict;
  readonly returns: number;
}

export interface Branch {
  readonly id: string;
  readonly owner: string;
  readonly vision: string;
  readonly nodes: readonly string[];
}

export type LogKind =
  | "roadmap.created"
  | "branch.added"
  | "node.added"
  | "node.started"
  | "node.submitted"
  | "node.consulted"
  | "node.committed"
  | "node.returned"
  | "node.replan"
  | "mutation.proposed"
  | "mutation.rejected"
  | "future.mutated"
  | "refused";

export interface LogEntry {
  readonly kind: LogKind;
  readonly by: string;
  readonly subject: string;
  readonly detail: string;
  readonly at: number;
}

export interface CrossNodeMessage {
  readonly seq: number;
  readonly from: {
    readonly node: string;
    readonly branch: string;
    readonly session: string;
    readonly who: string;
  };
  readonly to: string;
  readonly text: string;
  readonly at: number;
}

export interface Roadmap {
  readonly goal: string;
  readonly acceptance: readonly string[];
  readonly founders: readonly string[];
  readonly branches: readonly Branch[];
  readonly nodes: Readonly<Record<string, RamNode>>;
  readonly proposals: readonly Proposal[];
  readonly crosstalk: readonly CrossNodeMessage[];
  readonly log: readonly LogEntry[];
  readonly revision: number;
}

export interface Refusal {
  readonly ok: false;
  readonly reason: string;
  readonly roadmap: Roadmap;
}

export interface Applied {
  readonly ok: true;
  readonly roadmap: Roadmap;
}

export type Outcome = Applied | Refusal;

const MAX_LOG = 500;

function printableClip(value: unknown, max: number): string {
  let out = "";
  for (const ch of String(value ?? "")) {
    const code = ch.codePointAt(0) ?? 0;
    out += code < 0x20 || code === 0x7f ? " " : ch;
  }
  return out.replace(/\s+/g, " ").trim().slice(0, max);
}

function printableList(value: readonly unknown[] | undefined, max: number, each: number): readonly string[] {
  return (value ?? []).map((item) => printableClip(item, each)).filter(Boolean).slice(0, max);
}

function note(roadmap: Roadmap, entry: LogEntry): readonly LogEntry[] {
  const next = [...roadmap.log, entry];
  return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
}

function refuse(roadmap: Roadmap, by: string, subject: string, reason: string, at: number): Refusal {
  return {
    ok: false,
    reason,
    roadmap: {
      ...roadmap,
      log: note(roadmap, { kind: "refused", by: printableClip(by, 80), subject: printableClip(subject, 80), detail: reason, at }),
    },
  };
}

export function createRoadmap(input: {
  readonly goal: string;
  readonly acceptance?: readonly string[];
  readonly founders?: readonly string[];
  readonly at: number;
}): Roadmap {
  const goal = printableClip(input.goal, 600);
  return {
    goal,
    acceptance: printableList(input.acceptance, 12, 200),
    founders: printableList(input.founders, 8, 80),
    branches: [],
    nodes: {},
    proposals: [],
    crosstalk: [],
    log: [{ kind: "roadmap.created", by: "team", subject: goal.slice(0, 80), detail: goal, at: input.at }],
    revision: 1,
  };
}

export function addBranch(roadmap: Roadmap, input: {
  readonly id: string;
  readonly owner: string;
  readonly vision: string;
  readonly at: number;
}): Outcome {
  const id = printableClip(input.id, 60).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!id) return refuse(roadmap, input.owner, "", "il ramo ha bisogno di un id", input.at);
  if (roadmap.branches.some((b) => b.id === id)) {
    return refuse(roadmap, input.owner, id, `il ramo ${id} esiste gia'`, input.at);
  }
  const owner = printableClip(input.owner, 80);
  const vision = printableClip(input.vision, 400);
  if (!vision) return refuse(roadmap, owner, id, "un ramo senza visione non ha un metro per giudicare i suoi nodi", input.at);
  const branch: Branch = { id, owner, vision, nodes: [] };
  return {
    ok: true,
    roadmap: {
      ...roadmap,
      branches: [...roadmap.branches, branch],
      log: note(roadmap, { kind: "branch.added", by: owner, subject: id, detail: vision, at: input.at }),
      revision: roadmap.revision + 1,
    },
  };
}

function resolvedState(node: RamNode, nodes: Readonly<Record<string, RamNode>>): NodeState {
  if (node.state === "running" || node.state === "review" || node.state === "committed") return node.state;
  const pending = node.after.filter((id) => nodes[id]?.state !== "committed");
  if (pending.length) return "locked";
  return node.state === "returned" ? "returned" : "ready";
}

function relock(nodes: Readonly<Record<string, RamNode>>): Readonly<Record<string, RamNode>> {
  const out: Record<string, RamNode> = {};
  for (const [id, node] of Object.entries(nodes)) {
    const state = resolvedState(node, nodes);
    out[id] = state === node.state ? node : { ...node, state };
  }
  return out;
}

export function addNode(roadmap: Roadmap, input: {
  readonly id: string;
  readonly branch: string;
  readonly title: string;
  readonly mandate: string;
  readonly acceptance?: readonly string[];
  readonly after?: readonly string[];
  readonly by: string;
  readonly at: number;
}): Outcome {
  const id = printableClip(input.id, 40);
  const by = printableClip(input.by, 80);
  if (!id) return refuse(roadmap, by, "", "il nodo ha bisogno di un id", input.at);
  if (roadmap.nodes[id]) return refuse(roadmap, by, id, `il nodo ${id} esiste gia'`, input.at);
  const branch = roadmap.branches.find((b) => b.id === printableClip(input.branch, 60));
  if (!branch) return refuse(roadmap, by, id, `ramo sconosciuto: ${printableClip(input.branch, 60)}`, input.at);
  const mandate = printableClip(input.mandate, 900);
  if (!mandate) return refuse(roadmap, by, id, "un nodo senza mandato non e' assegnabile a nessuno", input.at);
  const after = printableList(input.after, 12, 40);
  const ignoto = after.find((ref) => !roadmap.nodes[ref]);
  if (ignoto) return refuse(roadmap, by, id, `prerequisito inesistente: ${ignoto}`, input.at);
  const node: RamNode = {
    id,
    branch: branch.id,
    title: printableClip(input.title, 160) || id,
    mandate,
    acceptance: printableList(input.acceptance, 10, 200),
    after,
    state: "ready",
    returns: 0,
  };
  const nodes = relock({ ...roadmap.nodes, [id]: node });
  return {
    ok: true,
    roadmap: {
      ...roadmap,
      nodes,
      branches: roadmap.branches.map((b) => (b.id === branch.id ? { ...b, nodes: [...b.nodes, id] } : b)),
      log: note(roadmap, { kind: "node.added", by, subject: id, detail: node.title, at: input.at }),
      revision: roadmap.revision + 1,
    },
  };
}

export function frontier(roadmap: Roadmap): readonly RamNode[] {
  return Object.values(roadmap.nodes)
    .filter((node) => node.state === "ready" || node.state === "returned")
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function startNode(roadmap: Roadmap, input: {
  readonly id: string;
  readonly sessionId: string;
  readonly by: string;
  readonly at: number;
}): Outcome {
  const id = printableClip(input.id, 40);
  const by = printableClip(input.by, 80);
  const node = roadmap.nodes[id];
  if (!node) return refuse(roadmap, by, id, `nodo sconosciuto: ${id}`, input.at);
  if (node.state === "locked") {
    const mancanti = node.after.filter((ref) => roadmap.nodes[ref]?.state !== "committed");
    return refuse(roadmap, by, id, `nodo bloccato: prima serve ${mancanti.join(", ")}`, input.at);
  }
  if (node.state !== "ready" && node.state !== "returned") {
    return refuse(roadmap, by, id, `nodo gia' ${node.state}`, input.at);
  }
  const sessionId = printableClip(input.sessionId, 120);
  if (!sessionId) return refuse(roadmap, by, id, "un nodo e' una sessione: serve l'id della sessione che lo esegue", input.at);
  const nodes = { ...roadmap.nodes, [id]: { ...node, state: "running" as const, sessionId } };
  return {
    ok: true,
    roadmap: {
      ...roadmap,
      nodes,
      log: note(roadmap, { kind: "node.started", by, subject: id, detail: sessionId, at: input.at }),
      revision: roadmap.revision + 1,
    },
  };
}

export function submitNode(roadmap: Roadmap, input: {
  readonly id: string;
  readonly transaction: NodeTransaction;
  readonly by: string;
  readonly at: number;
}): Outcome {
  const id = printableClip(input.id, 40);
  const by = printableClip(input.by, 80);
  const node = roadmap.nodes[id];
  if (!node) return refuse(roadmap, by, id, `nodo sconosciuto: ${id}`, input.at);
  if (node.state !== "running") return refuse(roadmap, by, id, `il nodo non e' in esecuzione (${node.state})`, input.at);
  const artifact = printableClip(input.transaction?.artifact, 400);
  const evidence = printableList(input.transaction?.evidence, 20, 300);
  if (!artifact) return refuse(roadmap, by, id, "consegna senza artefatto", input.at);
  if (!evidence.length) return refuse(roadmap, by, id, "consegna senza prove: dichiara cosa hai verificato e come", input.at);
  const transaction: NodeTransaction = {
    artifact,
    tests: printableList(input.transaction?.tests, 20, 300),
    evidence,
    commit: printableClip(input.transaction?.commit, 120),
    at: input.at,
  };
  const nodes = { ...roadmap.nodes, [id]: { ...node, state: "review" as const, transaction } };
  return {
    ok: true,
    roadmap: {
      ...roadmap,
      nodes,
      log: note(roadmap, { kind: "node.submitted", by, subject: id, detail: artifact, at: input.at }),
      revision: roadmap.revision + 1,
    },
  };
}

export function consultOnNode(roadmap: Roadmap, input: {
  readonly id: string;
  readonly who: string;
  readonly question: string;
  readonly by: string;
  readonly at: number;
}): Outcome {
  const id = printableClip(input.id, 40);
  const by = printableClip(input.by, 80);
  const who = printableClip(input.who, 80);
  const node = roadmap.nodes[id];
  if (!node) return refuse(roadmap, by, id, `nodo sconosciuto: ${id}`, input.at);
  if (!who) return refuse(roadmap, by, id, "a chi lo chiedi?", input.at);
  const question = printableClip(input.question, 600);
  if (!question) return refuse(roadmap, by, id, "una consultazione senza domanda non serve a nessuno", input.at);
  return {
    ok: true,
    roadmap: {
      ...roadmap,
      log: note(roadmap, { kind: "node.consulted", by, subject: `${id}->${who}`, detail: question, at: input.at }),
      revision: roadmap.revision + 1,
    },
  };
}

export function judgeNode(roadmap: Roadmap, input: {
  readonly id: string;
  readonly decision: Decision;
  readonly reason: string;
  readonly by: string;
  readonly consulted?: readonly string[];
  readonly at: number;
}): Outcome {
  const id = printableClip(input.id, 40);
  const by = printableClip(input.by, 80);
  const node = roadmap.nodes[id];
  if (!node) return refuse(roadmap, by, id, `nodo sconosciuto: ${id}`, input.at);
  if (node.state !== "review") return refuse(roadmap, by, id, `niente da giudicare: il nodo e' ${node.state}`, input.at);
  const branch = roadmap.branches.find((b) => b.id === node.branch);
  const titolare = branch ? branch.owner : "";
  if (by && titolare && by !== titolare && !roadmap.founders.includes(by)) {
    return refuse(roadmap, by, id, `il ramo ${node.branch} lo giudica ${titolare}`, input.at);
  }
  const reason = printableClip(input.reason, 600);
  if (input.decision !== "pass" && !reason) {
    return refuse(roadmap, by, id, "rimandare indietro senza ragioni non e' un giudizio", input.at);
  }
  const consulted = printableList(input.consulted, 8, 80);
  const verdict: Verdict = {
    decision: input.decision,
    by,
    reason,
    ...(consulted.length ? { consulted } : {}),
    at: input.at,
  };
  if (input.decision === "pass") {
    const nodes = relock({ ...roadmap.nodes, [id]: { ...node, state: "committed" as const, verdict } });
    return {
      ok: true,
      roadmap: {
        ...roadmap,
        nodes,
        log: note(roadmap, { kind: "node.committed", by, subject: id, detail: reason || node.title, at: input.at }),
        revision: roadmap.revision + 1,
      },
    };
  }
  if (input.decision === "return") {
    const nodes = relock({
      ...roadmap.nodes,
      [id]: { ...node, state: "returned" as const, verdict, returns: node.returns + 1 },
    });
    return {
      ok: true,
      roadmap: {
        ...roadmap,
        nodes,
        log: note(roadmap, { kind: "node.returned", by, subject: id, detail: reason, at: input.at }),
        revision: roadmap.revision + 1,
      },
    };
  }
  const nodes = { ...roadmap.nodes, [id]: { ...node, verdict } };
  return {
    ok: true,
    roadmap: {
      ...roadmap,
      nodes,
      log: note(roadmap, { kind: "node.replan", by, subject: id, detail: reason, at: input.at }),
      revision: roadmap.revision + 1,
    },
  };
}

export interface Mutation {
  readonly add?: readonly {
    readonly id: string;
    readonly branch: string;
    readonly title: string;
    readonly mandate: string;
    readonly acceptance?: readonly string[];
    readonly after?: readonly string[];
  }[];
  readonly drop?: readonly string[];
  readonly retarget?: readonly {
    readonly id: string;
    readonly mandate?: string;
    readonly acceptance?: readonly string[];
    readonly after?: readonly string[];
  }[];
}

export function proposeMutation(roadmap: Roadmap, input: {
  readonly id: string;
  readonly branch: string;
  readonly mutation: Mutation;
  readonly reason: string;
  readonly by: string;
  readonly at: number;
}): Outcome {
  const by = printableClip(input.by, 80);
  const id = printableClip(input.id, 60);
  if (!id) return refuse(roadmap, by, "", "la proposta ha bisogno di un id", input.at);
  if (roadmap.proposals.some((p) => p.id === id)) {
    return refuse(roadmap, by, id, `la proposta ${id} esiste gia'`, input.at);
  }
  const branch = printableClip(input.branch, 60);
  if (branch && !roadmap.branches.some((b) => b.id === branch)) {
    return refuse(roadmap, by, id, `ramo sconosciuto: ${branch}`, input.at);
  }
  const reason = printableClip(input.reason, 600);
  if (!reason) return refuse(roadmap, by, id, "una proposta senza il limite che l'ha causata non si puo' valutare", input.at);
  const prova = mutateFuture(roadmap, { mutation: input.mutation, by: roadmap.founders[0] ?? by, reason, at: input.at });
  if (!prova.ok) return refuse(roadmap, by, id, `proposta non applicabile: ${prova.reason}`, input.at);
  const proposal: Proposal = { id, by, branch, reason, mutation: input.mutation, state: "pending", at: input.at };
  return {
    ok: true,
    roadmap: {
      ...roadmap,
      proposals: [...roadmap.proposals, proposal],
      log: note(roadmap, { kind: "mutation.proposed", by, subject: id, detail: reason, at: input.at }),
      revision: roadmap.revision + 1,
    },
  };
}

export function resolveProposal(roadmap: Roadmap, input: {
  readonly id: string;
  readonly accept: boolean;
  readonly reason: string;
  readonly by: string;
  readonly at: number;
}): Outcome {
  const by = printableClip(input.by, 80);
  const id = printableClip(input.id, 60);
  const proposal = roadmap.proposals.find((p) => p.id === id);
  if (!proposal) return refuse(roadmap, by, id, `proposta sconosciuta: ${id}`, input.at);
  if (proposal.state !== "pending") return refuse(roadmap, by, id, `proposta gia' ${proposal.state}`, input.at);
  if (roadmap.founders.length && !roadmap.founders.includes(by)) {
    return refuse(roadmap, by, id, "sulle proposte decide il team che ha aperto la ramificazione", input.at);
  }
  const reason = printableClip(input.reason, 600);
  const segna = (state: Proposal["state"]): readonly Proposal[] =>
    roadmap.proposals.map((p) => (p.id === id ? { ...p, state } : p));
  if (!input.accept) {
    if (!reason) return refuse(roadmap, by, id, "rifiutare una proposta senza ragioni non e' una decisione", input.at);
    return {
      ok: true,
      roadmap: {
        ...roadmap,
        proposals: segna("rejected"),
        log: note(roadmap, { kind: "mutation.rejected", by, subject: id, detail: reason, at: input.at }),
        revision: roadmap.revision + 1,
      },
    };
  }
  const esito = mutateFuture(roadmap, {
    mutation: proposal.mutation,
    by,
    reason: reason || proposal.reason,
    at: input.at,
  });
  if (!esito.ok) return esito;
  return {
    ok: true,
    roadmap: {
      ...esito.roadmap,
      proposals: esito.roadmap.proposals.map((p) => (p.id === id ? { ...p, state: "accepted" as const } : p)),
    },
  };
}

export function mutateFuture(roadmap: Roadmap, input: {
  readonly mutation: Mutation;
  readonly by: string;
  readonly reason: string;
  readonly at: number;
}): Outcome {
  const by = printableClip(input.by, 80);
  if (roadmap.founders.length && !roadmap.founders.includes(by)) {
    return refuse(roadmap, by, "", "il futuro di un ramo lo riscrive il team che lo ha aperto", input.at);
  }
  const reason = printableClip(input.reason, 600);
  if (!reason) return refuse(roadmap, by, "", "una mutazione senza motivo non e' tracciabile", input.at);

  let nodes: Record<string, RamNode> = { ...roadmap.nodes };
  let branches = roadmap.branches.map((b) => ({ ...b, nodes: [...b.nodes] }));

  for (const id of printableList(input.mutation.drop, 40, 40)) {
    const node = nodes[id];
    if (!node) return refuse(roadmap, by, id, `nodo sconosciuto: ${id}`, input.at);
    if (node.state === "committed") return refuse(roadmap, by, id, `${id} e' gia' approvato: il passato non si tocca`, input.at);
    const dipendenti = Object.values(nodes).filter((other) => other.after.includes(id)).map((other) => other.id);
    if (dipendenti.length) return refuse(roadmap, by, id, `${id} sblocca ${dipendenti.join(", ")}: togli prima quelli`, input.at);
    delete nodes[id];
    branches = branches.map((b) => ({ ...b, nodes: b.nodes.filter((ref) => ref !== id) }));
  }

  for (const change of input.mutation.retarget ?? []) {
    const id = printableClip(change.id, 40);
    const node = nodes[id];
    if (!node) return refuse(roadmap, by, id, `nodo sconosciuto: ${id}`, input.at);
    if (node.state === "committed") return refuse(roadmap, by, id, `${id} e' gia' approvato: il passato non si tocca`, input.at);
    const after = change.after ? printableList(change.after, 12, 40) : node.after;
    const ignoto = after.find((ref) => ref !== id && !nodes[ref]);
    if (ignoto) return refuse(roadmap, by, id, `prerequisito inesistente: ${ignoto}`, input.at);
    if (after.includes(id)) return refuse(roadmap, by, id, `${id} non puo' dipendere da se stesso`, input.at);
    nodes[id] = {
      ...node,
      ...(change.mandate ? { mandate: printableClip(change.mandate, 900) } : {}),
      ...(change.acceptance ? { acceptance: printableList(change.acceptance, 10, 200) } : {}),
      after,
    };
  }

  for (const nuovo of input.mutation.add ?? []) {
    const id = printableClip(nuovo.id, 40);
    if (!id) return refuse(roadmap, by, "", "il nodo ha bisogno di un id", input.at);
    if (nodes[id]) return refuse(roadmap, by, id, `il nodo ${id} esiste gia'`, input.at);
    const branch = branches.find((b) => b.id === printableClip(nuovo.branch, 60));
    if (!branch) return refuse(roadmap, by, id, `ramo sconosciuto: ${printableClip(nuovo.branch, 60)}`, input.at);
    const mandate = printableClip(nuovo.mandate, 900);
    if (!mandate) return refuse(roadmap, by, id, "un nodo senza mandato non e' assegnabile a nessuno", input.at);
    const after = printableList(nuovo.after, 12, 40);
    const ignoto = after.find((ref) => !nodes[ref]);
    if (ignoto) return refuse(roadmap, by, id, `prerequisito inesistente: ${ignoto}`, input.at);
    nodes[id] = {
      id,
      branch: branch.id,
      title: printableClip(nuovo.title, 160) || id,
      mandate,
      acceptance: printableList(nuovo.acceptance, 10, 200),
      after,
      state: "ready",
      returns: 0,
    };
    branch.nodes.push(id);
  }

  const ciclo = trovaCiclo(nodes);
  if (ciclo) return refuse(roadmap, by, ciclo, `la mutazione chiude un anello: ${ciclo}`, input.at);

  return {
    ok: true,
    roadmap: {
      ...roadmap,
      nodes: relock(nodes),
      branches,
      log: note(roadmap, { kind: "future.mutated", by, subject: "", detail: reason, at: input.at }),
      revision: roadmap.revision + 1,
    },
  };
}

function trovaCiclo(nodes: Readonly<Record<string, RamNode>>): string {
  const stato = new Map<string, 1 | 2>();
  const cammino: string[] = [];
  const visita = (id: string): string => {
    const marchio = stato.get(id);
    if (marchio === 2) return "";
    if (marchio === 1) return [...cammino.slice(cammino.indexOf(id)), id].join(" -> ");
    stato.set(id, 1);
    cammino.push(id);
    for (const ref of nodes[id]?.after ?? []) {
      if (!nodes[ref]) continue;
      const trovato = visita(ref);
      if (trovato) return trovato;
    }
    cammino.pop();
    stato.set(id, 2);
    return "";
  };
  for (const id of Object.keys(nodes)) {
    const trovato = visita(id);
    if (trovato) return trovato;
  }
  return "";
}


const MAX_CROSSTALK = 300;

export function postAcrossNodes(roadmap: Roadmap, input: {
  readonly fromNode: string;
  readonly who: string;
  readonly to?: string;
  readonly text: string;
  readonly at: number;
}): Outcome {
  const fromNode = printableClip(input.fromNode, 40);
  const who = printableClip(input.who, 80) || "sessione";
  const mittente = roadmap.nodes[fromNode];
  if (!mittente) return refuse(roadmap, who, fromNode, `nodo sconosciuto: ${fromNode}`, input.at);
  if (!mittente.sessionId) {
    return refuse(roadmap, who, fromNode, `${fromNode} non e' stato preso da nessuna sessione: non ha una voce`, input.at);
  }
  const text = printableClip(input.text, 900);
  if (!text) return refuse(roadmap, who, fromNode, "messaggio vuoto", input.at);
  const to = printableClip(input.to, 40);
  if (to && !roadmap.nodes[to] && !roadmap.branches.some((b) => b.id === to)) {
    return refuse(roadmap, who, fromNode, `destinatario sconosciuto: ${to} (serve un nodo o un ramo)`, input.at);
  }
  if (to === fromNode) return refuse(roadmap, who, fromNode, "un nodo non scrive a se stesso", input.at);
  const message: CrossNodeMessage = {
    seq: (roadmap.crosstalk.at(-1)?.seq ?? 0) + 1,
    from: { node: fromNode, branch: mittente.branch, session: mittente.sessionId, who },
    to,
    text,
    at: input.at,
  };
  const crosstalk = [...roadmap.crosstalk, message];
  return {
    ok: true,
    roadmap: {
      ...roadmap,
      crosstalk: crosstalk.length > MAX_CROSSTALK ? crosstalk.slice(crosstalk.length - MAX_CROSSTALK) : crosstalk,
      revision: roadmap.revision + 1,
    },
  };
}

export function crosstalkFor(roadmap: Roadmap, input: {
  readonly node: string;
  readonly since?: number;
}): readonly CrossNodeMessage[] {
  const node = roadmap.nodes[printableClip(input.node, 40)];
  if (!node) return [];
  const since = Number(input.since) || 0;
  return roadmap.crosstalk.filter((m) => m.seq > since
    && m.from.node !== node.id
    && (!m.to || m.to === node.id || m.to === node.branch));
}

export function renderCrosstalk(message: CrossNodeMessage): string {
  const rotta = message.to ? ` -> ${message.to}` : " -> tutti";
  return `[altra sessione] ${message.from.who} · nodo ${message.from.node} · ramo ${message.from.branch}`
    + ` · sessione ${message.from.session}${rotta}: ${message.text}`;
}

export function progress(roadmap: Roadmap): readonly {
  readonly branch: string;
  readonly owner: string;
  readonly committed: number;
  readonly total: number;
  readonly current: string;
  readonly blocked: readonly string[];
}[] {
  return roadmap.branches.map((branch) => {
    const nodi = branch.nodes.map((id) => roadmap.nodes[id]).filter(Boolean) as RamNode[];
    const corrente = nodi.find((n) => n.state === "running" || n.state === "review")
      || nodi.find((n) => n.state === "ready" || n.state === "returned");
    return {
      branch: branch.id,
      owner: branch.owner,
      committed: nodi.filter((n) => n.state === "committed").length,
      total: nodi.length,
      current: corrente ? corrente.id : "",
      blocked: nodi.filter((n) => n.state === "locked").map((n) => n.id),
    };
  });
}
