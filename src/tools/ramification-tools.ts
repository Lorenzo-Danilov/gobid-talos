import type { Tool, ToolContext } from "../core/types.js";
import { resolveKingdomBus } from "../gobidgroup/kingdom-channel.js";
import { RamificationStore } from "../gobidgroup/ramification-store.js";
import { teamForSession } from "../gobidgroup/team-session.js";
import {
  addBranch,
  addNode,
  consultOnNode,
  crosstalkFor,
  frontier,
  judgeNode,
  postAcrossNodes,
  progress,
  proposeMutation,
  renderCrosstalk,
  resolveProposal,
  startNode,
  submitNode,
  type Decision,
  type Mutation,
  type Roadmap,
} from "../gobidgroup/ramification.js";
import { trimmedField } from "./input-fields.js";
import { speaker } from "./team-tools.js";


function conversationScope(ctx: ToolContext): string {
  return String(ctx.planStoreId || ctx.roomStoreId || ctx.sessionId || "default");
}

function openStore(ctx: ToolContext): RamificationStore | null {
  if (!ctx.sessionDir) return null;
  return RamificationStore.open(ctx.sessionDir, conversationScope(ctx));
}

function trimmedListField(input: Record<string, unknown>, key: string): readonly string[] {
  const value = input[key];
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item ?? "").trim()).filter(Boolean);
}

function noStore(): string {
  return "piano a rami non disponibile: manca una sessione persistente";
}

function segnaleNodo(node: { id: string; branch: string }, stato: string, extra?: string): string {
  return `[nodo] ${node.id} · ramo ${node.branch} · ${stato}${extra ? ` · ${extra}` : ""}`;
}

function renderRoadmap(roadmap: Roadmap): string {
  const righe: string[] = [`obiettivo: ${roadmap.goal}`];
  if (roadmap.acceptance.length) righe.push(`accettazione: ${roadmap.acceptance.join(" · ")}`);
  for (const riga of progress(roadmap)) {
    righe.push(
      `ramo ${riga.branch} (${riga.owner}): ${riga.committed}/${riga.total} approvati`
      + (riga.current ? `, ora ${riga.current}` : "")
      + (riga.blocked.length ? `, bloccati ${riga.blocked.join(", ")}` : ""),
    );
  }
  const prendibili = frontier(roadmap);
  righe.push(prendibili.length
    ? `prendibili adesso (indipendenti, possono partire in contemporanea): ${prendibili.map((n) => n.id).join(", ")}`
    : "niente di prendibile: o e' tutto in corso, o aspetta un giudizio");
  const inAttesa = roadmap.proposals.filter((p) => p.state === "pending");
  if (inAttesa.length) {
    righe.push(`proposte in attesa: ${inAttesa.map((p) => `${p.id} (${p.by}) ${p.reason}`).join(" | ")}`);
  }
  return righe.join("\n");
}

function teamNonSentita(ctx: ToolContext): string {
  const team = teamForSession(String(ctx.sessionId || ""));
  if (!team || !team.members.length) return "";
  const io = String(ctx.kingdom?.self || "orchestratore");
  const storia = resolveKingdomBus(process.env, ctx.sessionDir).history(team.id);
  const hoParlato = storia.some((m) => m.from === io);
  const hannoRisposto = storia.some((m) => m.from !== io);
  if (hoParlato && hannoRisposto) return "";
  const chi = team.members.map((m) => m.slug).join(", ");
  return `hai ingaggiato ${chi} ma `
    + (!hoParlato
      ? "non gli hai ancora detto niente. "
      : "non hai ancora sentito cosa ne pensano. ")
    + "Il percorso lo disegnate insieme: raccontagli la situazione con team_say, "
    + "senti il loro parere (team_wait), e solo dopo scrivi i rami. Chi lavorera' su un pezzo "
    + "sa cose che tu non sai — e' il motivo per cui l'hai chiamato.";
}

export const ramPlanTool: Tool = {
  name: "ram_plan",
  description:
    "Il PERCORSO di un lavoro che non si chiude in una conversazione: rami e nodi, un livello SOPRA i "
    + "passaggi. Ogni ramo ha un titolare e una visione (il metro con cui giudichera' i suoi nodi); ogni "
    + "nodo e' una sessione intera di lavoro, e un nodo si sblocca solo quando i suoi prerequisiti sono "
    + "stati APPROVATI, non quando sono finiti. Qui NON si scrivono i passaggi: dentro un nodo li pianifica "
    + "con gobidgroup_plan la sessione che lo esegue, che e' l'unica a sapere come farlo. Un mandato dice cosa "
    + "deve essere vero alla fine, non come arrivarci.",
  schema: {
    type: "object",
    properties: {
      goal: { type: "string", description: "l'obiettivo lungo, in una frase" },
      acceptance: { type: "array", items: { type: "string" }, description: "criteri di accettazione finali, verificabili" },
      founders: { type: "array", items: { type: "string" }, description: "chi puo' riscrivere il futuro dei rami (default: chi chiama)" },
      branches: {
        type: "array",
        description: "i rami del piano",
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "id breve del ramo, es. prodotto" },
            owner: { type: "string", description: "chi lo porta avanti e ne giudica i nodi" },
            vision: { type: "string", description: "cosa deve essere vero perche' il ramo sia riuscito" },
          },
          required: ["id", "vision"],
        },
      },
      nodes: {
        type: "array",
        description: "i nodi, in ordine; ognuno e' una sessione di lavoro",
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "id del nodo, es. N01" },
            branch: { type: "string", description: "ramo di appartenenza" },
            title: { type: "string" },
            mandate: { type: "string", description: "cosa deve essere VERO alla fine del nodo; non i passaggi per arrivarci" },
            acceptance: { type: "array", items: { type: "string" }, description: "criteri verificabili del nodo" },
            after: { type: "array", items: { type: "string" }, description: "nodi che devono essere approvati prima" },
          },
          required: ["id", "branch", "mandate"],
        },
      },
    },
    required: ["goal"],
  },
  handler: async (input, ctx) => {
    const store = openStore(ctx);
    if (!store) return noStore();
    const now = Date.now();
    const chi = speaker(ctx);
    if (!store.has()) {
      const muti = teamNonSentita(ctx);
      if (muti) return muti;
      const founders = trimmedListField(input, "founders");
      const creato = store.create({
        goal: trimmedField(input, "goal"),
        acceptance: trimmedListField(input, "acceptance"),
        founders: founders.length ? founders : [chi],
        at: now,
      });
      if (!creato.ok) return creato.reason;
    }
    const rami = Array.isArray(input["branches"]) ? (input["branches"] as Record<string, unknown>[]) : [];
    for (const ramo of rami) {
      const esito = store.apply((roadmap) => addBranch(roadmap, {
        id: String(ramo["id"] ?? ""),
        owner: String(ramo["owner"] ?? chi),
        vision: String(ramo["vision"] ?? ""),
        at: now,
      }));
      if (!esito.ok) return `ramo ${String(ramo["id"] ?? "")}: ${esito.reason}`;
    }
    const nodi = Array.isArray(input["nodes"]) ? (input["nodes"] as Record<string, unknown>[]) : [];
    for (const nodo of nodi) {
      const esito = store.apply((roadmap) => addNode(roadmap, {
        id: String(nodo["id"] ?? ""),
        branch: String(nodo["branch"] ?? ""),
        title: String(nodo["title"] ?? ""),
        mandate: String(nodo["mandate"] ?? ""),
        acceptance: Array.isArray(nodo["acceptance"]) ? (nodo["acceptance"] as unknown[]).map(String) : [],
        after: Array.isArray(nodo["after"]) ? (nodo["after"] as unknown[]).map(String) : [],
        by: chi,
        at: now,
      }));
      if (!esito.ok) return `nodo ${String(nodo["id"] ?? "")}: ${esito.reason}`;
    }
    const roadmap = store.current();
    return roadmap ? renderRoadmap(roadmap) : noStore();
  },
};

export const ramStatusTool: Tool = {
  name: "ram_status",
  description:
    "Dove e' arrivato il piano a rami: cosa e' approvato, cosa e' in corso, cosa e' bloccato e da cosa, "
    + "quali nodi sono PRENDIBILI adesso. Chiamalo all'inizio di una sessione che continua un lavoro lungo: "
    + "si riparte dalla frontiera, non dal principio.",
  schema: { type: "object", properties: {} },
  handler: async (_input, ctx) => {
    const store = openStore(ctx);
    if (!store) return noStore();
    const roadmap = store.current();
    if (!roadmap) return "nessun piano a rami per questa conversazione";
    return renderRoadmap(roadmap);
  },
};

export const ramTakeTool: Tool = {
  name: "ram_take",
  description:
    "Prendi un nodo prendibile: da qui in avanti questa sessione E' quel nodo. Ritorna il mandato e i "
    + "criteri di accettazione. Un nodo bloccato viene rifiutato dicendo cosa manca.",
  schema: {
    type: "object",
    properties: { node: { type: "string", description: "id del nodo" } },
    required: ["node"],
  },
  handler: async (input, ctx) => {
    const store = openStore(ctx);
    if (!store) return noStore();
    const id = trimmedField(input, "node");
    const esito = store.apply((roadmap) => startNode(roadmap, {
      id,
      sessionId: String(ctx.sessionId || ""),
      by: speaker(ctx),
      at: Date.now(),
    }));
    if (!esito.ok) return esito.reason;
    const node = esito.roadmap?.nodes[id];
    const branch = esito.roadmap?.branches.find((b) => b.id === node?.branch);
    if (!node) return esito.reason || "nodo preso";
    return [
      `preso ${node.id} (${node.branch})`,
      `mandato: ${node.mandate}`,
      branch ? `visione del ramo: ${branch.vision}` : "",
      node.acceptance.length ? `accettazione: ${node.acceptance.join(" · ")}` : "",
      "Adesso pianifica i TUOI passaggi con gobidgroup_plan (compaiono sulla board) e lavora: il percorso a "
      + "rami non si tocca da qui. Quando hai finito consegna con ram_submit — senza artefatto e senza "
      + "prove non e' una consegna.",
      segnaleNodo(node, "in corso", `sessione ${String(ctx.sessionId || "")}`),
    ].filter(Boolean).join("\n");
  },
};

export const ramSubmitTool: Tool = {
  name: "ram_submit",
  description:
    "Consegna il nodo che questa sessione sta eseguendo: cosa hai prodotto, cosa hai verificato e come, "
    + "e il commit che lo fissa. La consegna NON sblocca i nodi successivi: li sblocca il giudizio di chi "
    + "possiede il ramo.",
  schema: {
    type: "object",
    properties: {
      node: { type: "string", description: "id del nodo" },
      artifact: { type: "string", description: "cosa hai prodotto (percorso, componente, documento)" },
      tests: { type: "array", items: { type: "string" }, description: "prove eseguite" },
      evidence: { type: "array", items: { type: "string" }, description: "cosa hai osservato che lo dimostra" },
      commit: { type: "string", description: "commit o marcatore che fissa il lavoro" },
    },
    required: ["node", "artifact", "evidence"],
  },
  handler: async (input, ctx) => {
    const store = openStore(ctx);
    if (!store) return noStore();
    const now = Date.now();
    const esito = store.apply((roadmap) => submitNode(roadmap, {
      id: trimmedField(input, "node"),
      transaction: {
        artifact: trimmedField(input, "artifact"),
        tests: trimmedListField(input, "tests"),
        evidence: trimmedListField(input, "evidence"),
        commit: trimmedField(input, "commit"),
        at: now,
      },
      by: speaker(ctx),
      at: now,
    }));
    if (!esito.ok) return esito.reason;
    const consegnato = esito.roadmap?.nodes[trimmedField(input, "node")];
    return [
      `${trimmedField(input, "node")} consegnato, in attesa di giudizio`,
      consegnato ? segnaleNodo(consegnato, "consegnato") : "",
    ].filter(Boolean).join(String.fromCharCode(10));
  },
};

export const ramAskTool: Tool = {
  name: "ram_ask",
  description:
    "Chiedi a qualcuno un parere su un nodo consegnato, prima di giudicarlo: a chi lo ha fatto, o a chi "
    + "conosce il pezzo che tocca. Resta la traccia della domanda; la risposta arriva parlando.",
  schema: {
    type: "object",
    properties: {
      node: { type: "string", description: "id del nodo" },
      who: { type: "string", description: "a chi lo chiedi" },
      question: { type: "string", description: "la domanda" },
    },
    required: ["node", "who", "question"],
  },
  handler: async (input, ctx) => {
    const store = openStore(ctx);
    if (!store) return noStore();
    const esito = store.apply((roadmap) => consultOnNode(roadmap, {
      id: trimmedField(input, "node"),
      who: trimmedField(input, "who"),
      question: trimmedField(input, "question"),
      by: speaker(ctx),
      at: Date.now(),
    }));
    return esito.ok ? `chiesto a ${trimmedField(input, "who")} su ${trimmedField(input, "node")}` : esito.reason;
  },
};

export const ramJudgeTool: Tool = {
  name: "ram_judge",
  description:
    "Il cancello: giudica un nodo consegnato rispetto alla visione del ramo e ai criteri del nodo. "
    + "`pass` sblocca i nodi che dipendevano da lui; `return` lo rimanda indietro con le ragioni; "
    + "`replan` dice che il lavoro ha scoperto qualcosa che rende sbagliato il seguito — allora si propone "
    + "una riscrittura con ram_propose. Giudica chi possiede il ramo.",
  schema: {
    type: "object",
    properties: {
      node: { type: "string", description: "id del nodo" },
      decision: { type: "string", enum: ["pass", "return", "replan"], description: "l'esito" },
      reason: { type: "string", description: "il perche' (obbligatorio se non e' pass)" },
      consulted: { type: "array", items: { type: "string" }, description: "con chi ne hai parlato" },
    },
    required: ["node", "decision"],
  },
  handler: async (input, ctx) => {
    const store = openStore(ctx);
    if (!store) return noStore();
    const decision = trimmedField(input, "decision") as Decision;
    if (!["pass", "return", "replan"].includes(decision)) return "decisione non valida: pass, return o replan";
    const esito = store.apply((roadmap) => judgeNode(roadmap, {
      id: trimmedField(input, "node"),
      decision,
      reason: trimmedField(input, "reason"),
      consulted: trimmedListField(input, "consulted"),
      by: speaker(ctx),
      at: Date.now(),
    }));
    if (!esito.ok) return esito.reason;
    if (!esito.roadmap) return "giudicato";
    const giudicato = esito.roadmap.nodes[trimmedField(input, "node")];
    const stato = decision === "pass" ? "approvato" : decision === "return" ? "rimandato indietro" : "da ripianificare";
    return [
      renderRoadmap(esito.roadmap),
      giudicato ? segnaleNodo(giudicato, stato, trimmedField(input, "reason")) : "",
    ].filter(Boolean).join(String.fromCharCode(10));
  },
};

export const ramProposeTool: Tool = {
  name: "ram_propose",
  description:
    "Proponi di riscrivere il FUTURO di un ramo, quando il lavoro ha scoperto un limite che il seguito "
    + "del piano dava per risolto. Non lo applichi: lo proponi, con il motivo, e decide il team che ha "
    + "aperto la ramificazione. I nodi gia' approvati non si toccano.",
  schema: {
    type: "object",
    properties: {
      id: { type: "string", description: "id della proposta, es. P1" },
      branch: { type: "string", description: "ramo interessato" },
      reason: { type: "string", description: "il limite che l'ha causata" },
      add: {
        type: "array",
        description: "nodi da aggiungere",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            branch: { type: "string" },
            title: { type: "string" },
            mandate: { type: "string" },
            acceptance: { type: "array", items: { type: "string" } },
            after: { type: "array", items: { type: "string" } },
          },
          required: ["id", "branch", "mandate"],
        },
      },
      drop: { type: "array", items: { type: "string" }, description: "nodi non ancora consegnati da togliere" },
      retarget: {
        type: "array",
        description: "nodi da riscrivere (mandato, criteri, prerequisiti)",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            mandate: { type: "string" },
            acceptance: { type: "array", items: { type: "string" } },
            after: { type: "array", items: { type: "string" } },
          },
          required: ["id"],
        },
      },
    },
    required: ["id", "reason"],
  },
  handler: async (input, ctx) => {
    const store = openStore(ctx);
    if (!store) return noStore();
    const mutation: Mutation = {
      ...(Array.isArray(input["add"]) ? { add: input["add"] as Mutation["add"] } : {}),
      ...(Array.isArray(input["drop"]) ? { drop: trimmedListField(input, "drop") } : {}),
      ...(Array.isArray(input["retarget"]) ? { retarget: input["retarget"] as Mutation["retarget"] } : {}),
    };
    const esito = store.apply((roadmap) => proposeMutation(roadmap, {
      id: trimmedField(input, "id"),
      branch: trimmedField(input, "branch"),
      mutation,
      reason: trimmedField(input, "reason"),
      by: speaker(ctx),
      at: Date.now(),
    }));
    return esito.ok
      ? `proposta ${trimmedField(input, "id")} in attesa: decide il team che ha aperto la ramificazione`
      : esito.reason;
  },
};

export const ramDecideTool: Tool = {
  name: "ram_decide",
  description:
    "Decidi su una proposta di riscrittura: accettata, il futuro del ramo cambia adesso; rifiutata, "
    + "servono le ragioni. Decide solo il team che ha aperto la ramificazione.",
  schema: {
    type: "object",
    properties: {
      id: { type: "string", description: "id della proposta" },
      accept: { type: "boolean", description: "true accetta, false rifiuta" },
      reason: { type: "string", description: "il perche'" },
    },
    required: ["id", "accept"],
  },
  handler: async (input, ctx) => {
    const store = openStore(ctx);
    if (!store) return noStore();
    const esito = store.apply((roadmap) => resolveProposal(roadmap, {
      id: trimmedField(input, "id"),
      accept: input["accept"] === true,
      reason: trimmedField(input, "reason"),
      by: speaker(ctx),
      at: Date.now(),
    }));
    if (!esito.ok) return esito.reason;
    return esito.roadmap ? renderRoadmap(esito.roadmap) : "deciso";
  },
};

export const ramTellTool: Tool = {
  name: "ram_tell",
  description:
    "Scrivi a un altro nodo del piano, cioe' a un'ALTRA sessione. Usalo quando scopri qualcosa che "
    + "riguarda il lavoro di un altro ramo. Chi legge vedra' che arriva da un'altra sessione, con nodo, "
    + "ramo e sessione di provenienza: non e' un collega della sua attivita. Ometti `to` per dirlo a tutti.",
  schema: {
    type: "object",
    properties: {
      from: { type: "string", description: "il nodo da cui scrivi (quello che questa sessione sta eseguendo)" },
      to: { type: "string", description: "nodo o ramo destinatario; ometti per tutti" },
      text: { type: "string", description: "il messaggio" },
    },
    required: ["from", "text"],
  },
  handler: async (input, ctx) => {
    const store = openStore(ctx);
    if (!store) return noStore();
    const esito = store.apply((roadmap) => postAcrossNodes(roadmap, {
      fromNode: trimmedField(input, "from"),
      who: speaker(ctx),
      to: trimmedField(input, "to"),
      text: trimmedField(input, "text"),
      at: Date.now(),
    }));
    return esito.ok ? "inviato" : esito.reason;
  },
};

export const ramHearTool: Tool = {
  name: "ram_hear",
  description:
    "Leggi cosa ti hanno scritto le ALTRE sessioni del piano. Ogni riga dice da quale nodo, ramo e "
    + "sessione arriva. Controllalo prima di dare per buono qualcosa che un altro ramo potrebbe aver "
    + "smentito.",
  schema: {
    type: "object",
    properties: {
      node: { type: "string", description: "il nodo che questa sessione sta eseguendo" },
      since: { type: "number", description: "leggi solo dopo questo numero di sequenza" },
    },
    required: ["node"],
  },
  handler: async (input, ctx) => {
    const store = openStore(ctx);
    if (!store) return noStore();
    const roadmap = store.current();
    if (!roadmap) return "nessun piano a rami per questa conversazione";
    const messaggi = crosstalkFor(roadmap, {
      node: trimmedField(input, "node"),
      since: Number(input["since"]) || 0,
    });
    if (!messaggi.length) return "niente dalle altre sessioni";
    return messaggi.map((m) => `${m.seq}. ${renderCrosstalk(m)}`).join("\n");
  },
};

export const ramificationTools: readonly Tool[] = [
  ramPlanTool,
  ramStatusTool,
  ramTakeTool,
  ramSubmitTool,
  ramAskTool,
  ramJudgeTool,
  ramProposeTool,
  ramDecideTool,
  ramTellTool,
  ramHearTool,
];
