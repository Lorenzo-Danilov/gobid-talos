import {runtimeEvents} from "../core/runtime-events.js";
import { readTeamHandoff, type TeamHandoff } from "../gobidgroup/team-handoff.js";
import type { LiveTeam } from "../gobidgroup/team-session.js";
import type { SpawnAgentSpec, Tool, ToolContext } from "../core/types.js";
import { resolveKingdomBus } from "../gobidgroup/kingdom-channel.js";
import { MemoryStore } from "../gobidgroup/memory-store.js";
import { pendingMembers, teamById, teamByKingdom, teamForSession } from "../gobidgroup/team-session.js";
import { applyPlanHandoff, mandateStillOpen, memberSlug, parseTeamMembers, planHandoff, reassignMember } from "./team-input.js";
import { kingdomLive } from "../gobidgroup/kingdom-live.js";
import { messageAgent } from "./agent-tools.js";


const WAIT_DEFAULT_S = 30;
const WAIT_MAX_S = 60;
const engagements = new Set<string>();

function speaker(ctx: ToolContext): string {
  return String(ctx.kingdom?.self || "orchestratore");
}

function channelId(ctx: ToolContext): string {
  if (ctx.kingdom?.id) return ctx.kingdom.id;
  const team = teamForSession(String(ctx.sessionId || ""));
  return team?.id ?? (ctx.sessionDir ? readTeamHandoff(ctx.sessionDir, String(ctx.sessionId || ""))?.id : undefined) ?? "";
}

function noTeam(): string {
  return "nessuna squadra al lavoro: ingaggiala con team_engage";
}

function bus(ctx: ToolContext) {
  return resolveKingdomBus(ctx.env ?? process.env, ctx.sessionDir);
}

function fmt(m: { from: string; to: string | null; text: string }): string {
  return `${m.from} -> ${m.to ?? "tutti"}: ${m.text}`;
}

function text(input: Record<string, unknown>, key: string): string {
  const value = input[key];
  return typeof value === "string" ? value.trim() : "";
}

async function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new Error("interrotto")); return; }
    const cleanup = (): void => { clearTimeout(timer); signal.removeEventListener("abort", onAbort); };
    const onAbort = (): void => { cleanup(); reject(new Error("interrotto")); };
    const timer = setTimeout(() => { cleanup(); resolve(); }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function currentTeam(ctx: ToolContext) {
  return ctx.kingdom?.id ? teamByKingdom(ctx.kingdom.id) : teamForSession(String(ctx.sessionId || ""));
}

function addressKey(value: string): string {
  return value.split("/").map(memberSlug).join("/");
}

function teamAddress(value: string, ctx: ToolContext): { address: string; known: boolean; members: readonly string[] } {
  const members = [...new Set(["orchestratore", ...(currentTeam(ctx)?.members.map((member) => member.slug) ?? []),
    ...(ctx.kingdom?.peers ?? []), ...kingdomLive.slugs(channelId(ctx))])];
  const key = addressKey(value);
  const parent = speaker(ctx).split("/").slice(0, -1).join("/");
  const address = members.find((member) => addressKey(member) === key)
    ?? (parent ? members.find((member) => addressKey(member) === addressKey(`${parent}/${value}`)) : undefined);
  return { address: address ?? key, known: Boolean(address), members };
}

export const teamEngageTool: Tool = {
  name: "team_engage",
  description:
    "Ingaggia collaboratori quando l'utente richiede lavoro di team o delega. Assegna un mandate completo "
    + "con risultato atteso e verifica, oppure group/tasks del piano esistente. Gli incarichi indipendenti "
    + "partono in parallelo entro il limite; after attende il successo dei prerequisiti e ne riceve i risultati. "
    + "Dichiara area con percorsi concreti: senza worktree le aree sovrapposte o mancanti si eseguono in sequenza. "
    + "Le aree coordinano il lavoro, non sono una sandbox. Torna subito sull'host asincrono. "
    + "Coordina con team_say/team_inbox, lavora su attivita' indipendenti e raccogli stato e risultati con "
    + "team_report prima della consegna. Non duplicare una squadra ancora attiva. Un collaboratore che ha finito "
    + "si riusa con team_say(to, group, tasks) invece di ingaggiarne un altro: tiene il suo contesto e il piano resta tracciato. "
    + "Piu' attivita' dello stesso gruppo allo stesso collaboratore: tasks:[\"T01\",\"T02\"].",
  schema: {
    type: "object",
    properties: {
      members: {
        type: "array",
        minItems: 1,
        maxItems: 32,
        description: "i collaboratori da ingaggiare",
        items: {
          type: "object",
          properties: {
            slug: { type: "string", description: "nome breve, es. recon-frontend" },
            role: { type: "string", description: "di cosa si occupa" },
            mandate: { type: "string", description: "compito completo con risultato atteso e verifica; opzionale con group" },
            group: { type: "string", description: "gruppo del piano esistente assegnato al collaboratore" },
            tasks: { type: "array", items: { type: "string" }, description: "attivita del gruppo (T01 o bit); default tutte le aperte" },
            area: {
              type: "array",
              items: { type: "string" },
              description: "percorsi di competenza (es. src/api), senza glob. Aree disgiunte consentono concorrenza nella cartella condivisa",
            },
            after: {
              type: "array",
              items: { type: "string" },
              description: "slug dei prerequisiti nello stesso ingaggio; parte solo dopo il loro successo. Ometti per lavori indipendenti",
            },
            model: { type: "string", description: "modello dedicato; ometti per ereditare" },
            effort: { type: "string", enum: ["low", "medium", "high", "max"] },
            parent: { type: "string", description: "a chi risponde (default: chi ingaggia)" },
            instructions: { type: "string", description: "istruzioni aggiuntive in Markdown" },
            tools: {
              type: "object",
              description: "cosa puo' e non puo' usare",
              properties: {
                allow: { type: "array", items: { type: "string" } },
                deny: { type: "array", items: { type: "string" } },
              },
            },
          },
          required: ["slug"],
        },
      },
      why: { type: "string", description: "perche' ti serve una mano: lo legge l'utente" },
    },
    required: ["members"],
  },
  handler: async (input, ctx) => {
    if (!ctx.spawnKingdom) return "non posso ingaggiare collaboratori in questo contesto";
    let members: readonly SpawnAgentSpec[];
    try { members = parseTeamMembers(input["members"], ctx); }
    catch (error) { return { output: `errore: ${(error as Error).message}`, isError: true }; }
    const session = String(ctx.sessionId ?? "");
    const active = teamForSession(session);
    if (engagements.has(session) || (active && !active.done)) {
      return { output: "team gia' in avvio o al lavoro: usa team_report e team_say per coordinarlo", isError: true };
    }
    engagements.add(session);
    try {
      const dettaglio = `${members.length} collaborator${members.length === 1 ? "e" : "i"}: `
        + members.map((m) => m.slug).join(", ") + (text(input, "why") ? `; ${text(input, "why")}` : "");
      const ok = await ctx.confirm("team_engage", dettaglio);
      if (!ok) return "Ingaggio rifiutato dall'utente";
      if (ctx.signal.aborted) return "ingaggio interrotto";
      const result = await ctx.spawnKingdom(members, { detach: true });
      for (const name of ["team_say", "team_inbox", "team_wait", "team_report", "gobidgroup_status"]) ctx.tools?.promote?.(name);
      return result;
    } finally { engagements.delete(session); }
  },
};

export const teamSayTool: Tool = {
  name: "team_say",
  description:
    "Parla con la squadra mentre lavora: assegna un compito, precisa cosa serve, correggi una direzione "
    + "sbagliata prima che diventi lavoro buttato. `to` = nome di un collaboratore, oppure ometti per "
    + "dirlo a tutti. Vale anche fra collaboratori: annuncia cosa hai finito e cosa sblocca, o chiedi "
    + "un prerequisito. Un collaboratore in pausa lo legge subito; uno che ha gia' finito riprende il "
    + "lavoro con tutto il suo contesto e il messaggio come nuovo compito (risultato con team_report/team_wait). "
    + "PASSAGGIO DI CONSEGNA: con `group` (e opz. `tasks`) assegni a un collaboratore che ha finito un nuovo "
    + "gruppo/attivita' del piano, mantenendo il suo contesto: il vecchio incarico si libera e il nuovo ha un solo "
    + "proprietario. Se il gruppo ha un prerequisito ancora aperto torna un errore col motivo (chi lo sta facendo); "
    + "`force: true` parte comunque, scollega la dipendenza dal piano e lascia una nota. Senza `group`, se il suo "
    + "gruppo e' gia' completo, il messaggio e' una conversazione libera. Esempio: "
    + "{to:\"stile\", group:\"marketing\", tasks:[\"T05\"], text:\"...\"}.",
  schema: {
    type: "object",
    properties: {
      to: { type: "string", description: "destinatario; ometti per tutti" },
      text: { type: "string", description: "il messaggio" },
      group: { type: "string", description: "passaggio di consegna: gruppo del piano da assegnare a `to` (che deve aver finito)" },
      tasks: { type: "array", items: { type: "string" }, description: "attivita del gruppo (T01 o bit); default tutte le aperte" },
      force: { type: "boolean", description: "con group: parte anche se un prerequisito del gruppo e' ancora aperto (tracciato nel piano)" },
    },
    required: ["text"],
  },
  handler: async (input, ctx) => {
    const id = channelId(ctx);
    if (!id) return noTeam();
    const messaggio = text(input, "text");
    if (!messaggio) return "errore: messaggio vuoto";
    const recipient = text(input, "to");
    const routed = teamAddress(recipient, ctx);
    const to = recipient ? routed.address : null;
    if (to && !routed.known && (currentTeam(ctx) || ctx.kingdom?.peers?.length)) {
      return { output: `destinatario sconosciuto: ${to}; membri: ${routed.members.join(", ")}`, isError: true };
    }
    const team = currentTeam(ctx);
    const member = to && !ctx.kingdom ? team?.members.find((candidate) => candidate.slug === to) : undefined;
    const group = text(input, "group");
    const refs = Array.isArray(input["tasks"]) ? (input["tasks"] as unknown[]).map((ref) => String(ref).trim()).filter(Boolean) : [];
    if (group || refs.length) {
      if (!group) return { output: "errore: tasks richiede group", isError: true };
      if (ctx.kingdom) return { output: "errore: solo chi coordina la squadra puo' riassegnare gruppi del piano", isError: true };
      if (!to || !member || !team) return { output: "errore: il passaggio di consegna richiede `to` = un collaboratore della squadra", isError: true };
      if (!(member.status === "completed" || member.status === "failed") || kingdomLive.has(id, member.slug)) {
        return { output: `errore: ${member.slug} sta ancora lavorando: non si cambia il suo incarico a meta'. Aspetta che finisca (team_wait from=${member.slug}) o scrivigli senza group`, isError: true };
      }
      let handoff: ReturnType<typeof planHandoff>;
      try { handoff = planHandoff(ctx, team.members, member.slug, group, refs, input["force"] === true); }
      catch (error) { return { output: `errore: ${(error as Error).message}`, isError: true }; }
      const sent = await messageAgent(ctx, team, reassignMember(member, handoff.castle, handoff.tasks), messaggio, speaker(ctx), false);
      const failed = typeof sent === "string" ? false : sent.isError === true;
      if (failed) return sent;
      applyPlanHandoff(ctx, handoff, member.slug);
      const note = ` Nuovo incarico: ${handoff.castle}/${handoff.tasks.join(",")}${handoff.forced.length ? ` (force: dipendenza ignorata, ${handoff.forced.join(", ")})` : ""}.`;
      return typeof sent === "string" ? sent + note : { ...sent, output: sent.output + note };
    }
    if (member && team && (member.status === "completed" || member.status === "failed") && !kingdomLive.has(id, member.slug)) {
      const resumable = member.castle && !mandateStillOpen(ctx, member.castle, member.tasks) ? reassignMember(member) : member;
      return messageAgent(ctx, team, resumable, messaggio, speaker(ctx), false);
    }
    const m = await bus(ctx).postAsync(id, speaker(ctx), to, messaggio, Date.now());
    if (team && speaker(ctx) !== "orchestratore" && (!to || to === "orchestratore")) {
      runtimeEvents.publish(team.sessionId, "team_message", {teamId: id, from: m.from, seq: m.seq}, `team:${id}:${m.seq}`);
    }
    const recipients = to ? [to] : kingdomLive.slugs(id).filter((slug) => slug !== speaker(ctx));
    for (const slug of recipients) {
      if (kingdomLive.reachable(id, slug)) kingdomLive.deliver(id, slug, `[Messaggio da ${speaker(ctx)}] ${messaggio}`);
    }
    if (ctx.sessionDir) {
      try {
        MemoryStore.open(ctx.sessionDir, ctx.roomStoreId ?? id).append({
          type: "team.message",
          domain: "kingdom",
          subject: `${m.from}->${m.to ?? "tutti"}`,
          summary: messaggio,
          body: fmt(m),
          terms: [m.from, m.to ?? "tutti", ...messaggio.split(/\s+/)],
          links: [
            { rel: "from", target: m.from, domain: "kingdom" },
            ...(m.to ? [{ rel: "to", target: m.to, domain: "kingdom" }] : []),
          ],
          payload: { message: m },
          createdAt: m.ts,
        });
      } catch {
      }
    }
    return `detto ${fmt(m)}`;
  },
};

export const teamInboxTool: Tool = {
  name: "team_inbox",
  description:
    "Leggi cosa ti hanno detto: risposte, domande, annunci di cio' che e' pronto. Non blocca. "
    + "Controllalo prima di dare per fatto qualcosa che stava facendo un altro.",
  schema: { type: "object", properties: {team_id: {type: "string", description: "Squadra da leggere; omesso usa quella corrente."}} },
  handler: async (input, ctx) => {
    const requested = (input as {team_id?: string}).team_id;
    if (requested && requested !== channelId(ctx) && (!ctx.sessionId || (!teamById(ctx.sessionId, requested)
      && !(ctx.sessionDir && readTeamHandoff(ctx.sessionDir, ctx.sessionId, requested))))) return "squadra non appartenente alla sessione";
    const id = requested || channelId(ctx);
    if (!id) return noTeam();
    const msgs = await bus(ctx).inboxAsync(id, speaker(ctx));
    if (!msgs.length) return "niente di nuovo";
    return msgs.map(fmt).join("\n");
  },
};

export const teamWaitTool: Tool = {
  name: "team_wait",
  description:
    "Aspetta che arrivi un messaggio, o che la squadra finisca. Usalo SOLO se non hai altro di utile da "
    + "fare: se puoi andare avanti su un altro pezzo, vai avanti. Filtra per `from` e/o `contains`. "
    + "Scade dopo `timeout_s` e torna dicendo cosa sta ancora girando.",
  schema: {
    type: "object",
    properties: {
      from: { type: "string", description: "aspetta solo da questo collaboratore" },
      contains: { type: "string", description: "aspetta un messaggio che contiene questo testo" },
      timeout_s: { type: "number", description: `secondi di attesa (default ${WAIT_DEFAULT_S}, max ${WAIT_MAX_S})` },
    },
  },
  handler: async (input, ctx) => {
    const id = channelId(ctx);
    if (!id) return noTeam();
    const me = speaker(ctx);
    const from = addressKey(teamAddress(text(input, "from"), ctx).address);
    const contains = text(input, "contains").toLowerCase();
    const richiesti = Number(input["timeout_s"]);
    const secondi = Number.isFinite(richiesti) ? Math.min(WAIT_MAX_S, Math.max(1, richiesti)) : WAIT_DEFAULT_S;
    const scadenza = Date.now() + secondi * 1000;
    const combacia = (m: { from: string; text: string }): boolean =>
      (!from || addressKey(m.from) === from) && (!contains || m.text.toLowerCase().includes(contains));
    const canale = bus(ctx);
    for (;;) {
      if (ctx.signal.aborted || ctx.waitInterrupted?.()) return "attesa interrotta";
      const msgs = await canale.inboxAsync(id, me, combacia);
      if (msgs.length) return `arrivato:\n${msgs.map(fmt).join("\n")}`;
      const team = currentTeam(ctx);
      if (team && team.done) return `${team.failed ? "squadra terminata con errori" : "la squadra ha finito"}.\n${team.report}`;
      if (Date.now() >= scadenza) {
        const ancora = team ? pendingMembers(team) : [];
        return `nessuna risposta entro ${secondi}s`
          + (ancora.length ? `: stanno ancora lavorando ${ancora.join(", ")}` : "")
          + ". Vai avanti con quello che puoi.";
      }
      try { await sleep(Math.min(250, Math.max(1, scadenza - Date.now())), ctx.signal); } catch { return "attesa interrotta"; }
    }
  },
};

function reportResult(output: string, team: LiveTeam | TeamHandoff, live = true) {
  const references = team.members.flatMap((member) => (member.artifacts ?? []).slice(-6).map((ref) =>
    `[${member.slug}] output_page id="${ref.id}" scope="${ref.scope}" (${ref.name}, ${ref.chars} char)`));
  return {
    output: output + (references.length ? "\nArtefatti recuperabili:\n" + references.join("\n") : "")
      + ("persistenceError" in team && team.persistenceError ? "\nCheckpoint non salvato: " + team.persistenceError : ""),
    structuredContent: { team_id: team.id, revision: team.revision ?? 0, runtime: live ? "live" : "offline",
      done: team.done, failed: team.failed, members: team.members,
      ...("persistenceError" in team && team.persistenceError ? { persistenceError: team.persistenceError } : {}) },
  };
}

export const teamReportTool: Tool = {
  name: "team_report",
  description: "Raccogli stato, task e risultati della squadra, con revisione e artefatti recuperabili via output_page. "
    + "Il checkpoint sopravvive al riavvio. wait=true attende fino a timeout_s; altrimenti torna subito.",
  schema: {
    type: "object",
    properties: {
      team_id: { type: "string", description: "squadra di questa sessione da recuperare; default: la piu' recente" },
      wait: { type: "boolean", description: "true: aspetta che finiscano (fino a timeout_s)" },
      timeout_s: { type: "number", description: `secondi massimi di attesa (default ${WAIT_DEFAULT_S}, max ${WAIT_MAX_S})` },
    },
  },
  handler: async (input, ctx) => {
    const requested = typeof input["team_id"] === "string" ? input["team_id"].trim() : "";
    const team = requested ? teamById(ctx.sessionId ?? "", requested) : currentTeam(ctx);
    if (!team) {
      const saved = ctx.sessionDir && ctx.sessionId ? readTeamHandoff(ctx.sessionDir, ctx.sessionId, requested || undefined) : null;
      return saved ? reportResult(`Checkpoint squadra ${saved.id}, revisione ${saved.revision}. `
        + (saved.done ? "Lavoro terminato.\n" : "Runtime non attivo: gli incarichi incompleti vanno ripresi.\n")
        + (saved.failed ? "Sono presenti incarichi falliti.\n" : "")
        + (saved.report || saved.members.map((member) => `[${member.slug}] ${member.status}: ${member.summary ?? member.error ?? ""}`).join("\n")), saved, false) : noTeam();
    }
    const finished = (current: LiveTeam) => reportResult(`${current.failed ? "squadra terminata con errori:\n" : ""}${current.report || "la squadra ha finito"}`, current);
    if (team.done) return finished(team);
    const progress = team.members.map((member) => `[${member.slug}] ${member.status ?? "queued"}`
      + (member.error ? `: ${member.error}` : member.summary ? `: ${member.summary.slice(0, 600)}` : "")).join("\n");
    if (input["wait"] !== true) return reportResult(`stanno ancora lavorando: ${pendingMembers(team).join(", ")}.`
      + `\n${progress}\nContinua con quello che puoi, oppure chiama team_report con wait=true.`, team);
    const richiesti = Number(input["timeout_s"]);
    const secondi = Number.isFinite(richiesti) ? Math.min(WAIT_MAX_S, Math.max(1, richiesti)) : WAIT_DEFAULT_S;
    const deadline = Date.now() + secondi * 1000;
    const selected = () => teamById(team.sessionId, team.id) ?? team;
    while (Date.now() < deadline) {
      if (ctx.signal.aborted || ctx.waitInterrupted?.()) return reportResult("attesa interrotta; il lavoro del team non viene cancellato", selected());
      const current = selected();
      if (current?.done) return finished(current);
      try { await sleep(Math.min(250, Math.max(1, deadline - Date.now())), ctx.signal); }
      catch { return reportResult("attesa interrotta; il lavoro del team non viene cancellato", selected()); }
    }
    const current = selected();
    if (current.done) return finished(current);
    return reportResult(`non hanno ancora finito dopo ${secondi}s: ${pendingMembers(current).join(", ")}. Richiama team_report piu' tardi.`, current);
  },
};

export const teamTools: readonly Tool[] = [
  teamEngageTool,
  teamSayTool,
  teamInboxTool,
  teamWaitTool,
  teamReportTool,
];
