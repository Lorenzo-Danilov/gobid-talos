import { backgroundAgentsAllowed } from "../core/managed-policy.js";
import { sha256Hex } from "../core/sha256.js";
import {randomUUID} from "node:crypto";
import {agentDirectory} from "../core/agent-directory.js";
import {agentStart} from "../core/agent-start.js";
import {isDeepStrictEqual} from "node:util";
import {hookToolContext} from "../hooks/tool-context.js";
import {sessionAgentTypes,isAgentOffered} from "../plugins/mod-agent-types.js";
import { normalizeHookSpec } from "../hooks/spec.js";
import { Session } from "../core/session.js";
import { findAgentType, loadAgentTypes } from "../core/agent-types.js";
import type { ContentPart, Message, SpawnAgentSpec, Tool, ToolContext, ToolHandlerOutput } from "../core/types.js";
import { kingdomLive } from "../gobidgroup/kingdom-live.js";
import { AGENT_ASSIGNMENT, teamForSession, teamsForSession, type LiveTeam, type TeamMember } from "../gobidgroup/team-session.js";
import { memberSlug } from "./team-input.js";
import { gateSessionSend } from "../core/mod-native-events.js";
import { toolFailure } from "./tool-result.js";
import { trimmedField } from "./input-fields.js";
import { activeSubagents, maxConcurrentSubagents, subagentLimitError } from "../core/subagent-limit.js";
import { memberSettled } from "../gobidgroup/team-member-state.js";

export function subagentDefaultEffort(env: NodeJS.ProcessEnv): string {
  const value = (env["TALOS_SUBAGENT_EFFORT"] ?? "").trim().toLowerCase();
  return ["none", "minimal", "low", "medium", "high", "xhigh", "max"].includes(value) ? value : "";
}

function sessionTeam(ctx: ToolContext): LiveTeam | null {
  return teamForSession(String(ctx.sessionId || ""));
}

const reservedNames=new Map<string,Set<string>>();
function uniqueMemberName(base: string, team: LiveTeam | null,others:readonly string[]=[]): string {
  const root = memberSlug(base).slice(0, 48) || "agent";
  const taken = new Set([...(team?.members.map((member) => member.slug) ?? []),...others]);
  if (!taken.has(root)) return root;
  for (let n = 2; ; n++) if (!taken.has(`${root}-${n}`)) return `${root}-${n}`;
}

function forkSession(ctx: ToolContext, id: string): string | null {
  if (!ctx.sessionDir || !ctx.sessionId) return null;
  const live = ctx.liveSession?.();
  const history: Message[] = [...(live && live.id === ctx.sessionId ? live : Session.load(ctx.sessionDir, ctx.sessionId)).history()];
  while (history.length && history.at(-1)!.role === "assistant"
    && (history.at(-1)!.content as readonly ContentPart[]).some((part) => part.type === "tool_call")) history.pop();
  const fork = Session.create(ctx.sessionDir, id);
  for (const message of history) fork.append(message);
  return fork.id;
}

export async function messageAgent(ctx: ToolContext, team: LiveTeam, member: TeamMember, message: string, from: string,
  notify: boolean): Promise<ToolHandlerOutput | string> {
  if (memberSettled(member) && !kingdomLive.reachable(team.id, member.slug)) {
    if (!ctx.spawnKingdom) return toolFailure(`${member.slug} ha finito e qui non posso riprenderlo`);
    const resume = kingdomLive.beginResume(team.id, member.slug);
    if (!resume) return toolFailure(`${member.slug} sta gia' ripartendo: riprova fra poco`);
    const done = (): void => kingdomLive.endResume(team.id, member.slug, resume);
    let resumed: string;
    try {
      resumed = await ctx.spawnKingdom([{
        ...member[AGENT_ASSIGNMENT],slug: member.slug, role: member.role, goal: message,
        ...(member.area?.length ? { area: member.area } : {}),
        ...(member.castle ? { castle: member.castle } : {}),
        ...(member.tasks?.length ? { tasks: member.tasks } : {}),
        startSignal: resume.signal, onAgentStart: done, onAgentClose: done,
      }], { detach: backgroundAgentsAllowed(ctx.env ?? process.env), kingdomId: team.id, resumeSessions: { [member.slug]: `${team.id}-${member.slug}` }, ...(notify ? { notify: true } : {}) });
    } catch (error) { done(); throw error; }
    if (/^(?:errore|team non avviato)/i.test(resumed)) { done(); return toolFailure(resumed); }
    if (resume.signal.aborted) { done(); return `${member.slug} e' stato fermato mentre ripartiva: il messaggio non e' stato eseguito.`; }
    return `${member.slug} aveva finito: ripreso con il suo contesto e questo messaggio come compito.`
      + (notify ? " Riceverai una notifica quando finisce." : "");
  }
  if (!kingdomLive.reachable(team.id, member.slug)) return toolFailure(`${member.slug} non e' raggiungibile in questo momento`);
  const outcome = kingdomLive.deliver(team.id, member.slug, `[Messaggio da ${from}] ${message}`);
  return outcome.ok ? `consegnato a ${member.slug}: lo legge al prossimo passo` : toolFailure(outcome.error ?? "consegna non riuscita");
}

export const agentTool: Tool = {
  name: "agent",
  pinnedInputKeys:["wait_for_start","structured"],
  description:
    "Avvia un sub agent in background per un compito autonomo (come lo strumento Agent di Claude Code) e torna subito. "
    + "Quando finisce ricevi da solo una notifica con il suo report: non aspettarlo e non controllarlo a vuoto; "
    + "lavora ad altro o chiudi il turno. Il report non e' visibile all'utente: riporta tu cio' che conta. "
    + "Scegli subagent_type fra i tipi offerti nella richiesta corrente, inclusi quelli definiti in .talos/agents o .claude/agents. "
    + "Il prompt deve bastare da solo: obiettivo, contesto, cosa riportare. Piu' agenti indipendenti: avviali nella stessa risposta. "
    + "Per continuarne uno con il suo contesto usa send_message.",
  schema: {
    type: "object",
    properties: {
      description: { type: "string", description: "3-5 parole su cosa fa" },
      wait_for_start:{type:"boolean",description:"Attende la conferma nativa di avvio del worker"},
      structured:{type:"boolean",description:"Restituisce anche identità e modello dell’agente"},
      cwd:{type:"string",description:"Directory di lavoro del worker, relativa al chiamante o in una root workspace autorizzata"},
      prompt: { type: "string", description: "il compito completo" },
      subagent_type: { type: "string", description: "tipo di agente fra quelli offerti; ometti per il predefinito" },
      name: { type: "string", description: "nome con cui scrivergli; default dal tipo e dalla descrizione" },
      background: { type: "boolean", default: true, description: "false attende il report del sub agent nello stesso turno" },
      model: { type: "string", description: "modello provider/modello; ometti per quello del tipo o il tuo" },
      effort: { type: "string", enum: ["none", "minimal", "low", "medium", "high", "xhigh", "max"] },
      hooks: { type: "array", items: { type: "object" }, description: "Hook scoped al sub agent; dettagli mostrati prima del consenso" },
    },
    required: ["description", "prompt"],
  },
  handler: async (input, ctx) => {
    if (ctx.signal.aborted) return toolFailure("chiamata annullata");
    if (ctx.kingdom && !ctx.spawnKingdom?.supportsNested) return toolFailure("L’host non supporta la delega annidata in questo contesto");
    if (!ctx.spawnKingdom) return toolFailure("non posso avviare sub agent in questo contesto");
    if(input.wait_for_start===true&&!ctx.spawnKingdom.supportsStarted)return toolFailure('L’host non supporta la conferma di avvio: nessun agente accodato');
    const description = trimmedField(input, "description");
    const prompt = trimmedField(input, "prompt");
    if (!description || !prompt) return toolFailure("agent richiede description e prompt");
    const limitError = subagentLimitError(activeSubagents(teamsForSession(ctx.sessionId ?? "")), maxConcurrentSubagents(ctx.env ?? process.env));
    if (limitError) return toolFailure(limitError);
    const cwd = agentDirectory(input.cwd, ctx);
    const types = sessionAgentTypes(ctx,loadAgentTypes(ctx.cwd, ctx.env));
    const type = findAgentType(types, trimmedField(input, "subagent_type"));
    if (!type) {
      const available=[];for(const candidate of types)if(ctx.tools?.middleware?.currentOrigin().plugin!=="engine"||await isAgentOffered(candidate,ctx,ctx))available.push(candidate.name);
      return toolFailure(`tipo di agente sconosciuto; disponibili: ${available.join(", ")}`);
    }
    if(ctx.tools?.middleware?.currentOrigin().plugin === "engine"&&!await isAgentOffered(type,ctx,ctx))return toolFailure("Tipo di agente non offerto al modello: "+type.name);
    const team = sessionTeam(ctx);
    const words = description.split(/\s+/).filter((word) => word.length > 2).slice(0, 2).join("-") || description;
    const prefix = type.fork ? "fork" : type.name === "general-purpose" ? "" : type.name;
    const reservationKey=ctx.sessionId??ctx.cwd;let pending=reservedNames.get(reservationKey);if(!pending)reservedNames.set(reservationKey,pending=new Set());
    const baseName=trimmedField(input,"name")||(prefix?`${prefix}-${words}`:words);
    const scopedName=ctx.kingdom?memberSlug(baseName).slice(0,32)+"-"+sha256Hex(ctx.sessionId??ctx.kingdom.id+":"+ctx.kingdom.self).slice(0,12):baseName;
    const slug = uniqueMemberName(scopedName, team,[...teamsForSession(ctx.sessionId??"").flatMap(team=>team.members.map(member=>member.slug)),...pending]);
    pending.add(slug);try {
    const hooks = [...(type.hooks ?? []), ...(Array.isArray(input["hooks"]) ? input["hooks"].map(value => normalizeHookSpec(value as Record<string, unknown>)) : [])];
    const effort = trimmedField(input, "effort") || type.effort || subagentDefaultEffort(ctx.env ?? process.env);
    if (effort && !["none", "minimal", "low", "medium", "high", "xhigh", "max"].includes(effort)) return toolFailure("Effort non valido");
    const model = type.fork?ctx.modelContext?.model:trimmedField(input, "model") || type.model;
    const effectiveModel = model || ctx.modelContext?.model;
    const ok = await ctx.confirm("agent", `${type.name} ${slug}: ${description}\nModello: ${model??ctx.modelContext?.model??"ereditato"}\nDirectory: ${cwd}${type.isolation==="worktree"?"\nIsolamento: worktree":""}${hooks.length ? "\nHook del sub agent: " + JSON.stringify(hooks) : ""}`);
    if (!ok) return "Avvio dell'agente rifiutato dall'utente";
    if (ctx.signal.aborted) return toolFailure("avvio interrotto");
    hookToolContext.getStore()?.revalidatePermissionCall?.();
    if (agentDirectory(input.cwd, ctx) !== cwd) return toolFailure("Directory agente cambiata durante il consenso");
    if(!isDeepStrictEqual(findAgentType(sessionAgentTypes(ctx,loadAgentTypes(ctx.cwd,ctx.env)),type.name),type))return toolFailure("Definizione agente cambiata durante il consenso");
    const teamId = team?.id ?? (ctx.kingdom?`kw-${sha256Hex(ctx.sessionId??ctx.kingdom.id).slice(0,12)}-${randomUUID().slice(0,8)}`:`kw-${ctx.sessionId || "sessione"}-${Date.now().toString(36)}-a`);
    let resumeSessions: Record<string, string> | undefined;
    if (type.fork) {
      const forked = forkSession(ctx, `${teamId}-${slug}`);
      if (!forked) return toolFailure("fork non disponibile: questa sessione non e' salvata");
      resumeSessions = { [slug]: forked };
    }
    const startupController=new AbortController();
    const startSignal=AbortSignal.any([ctx.signal,startupController.signal,AbortSignal.timeout(120000)]);
    const startup=input.wait_for_start===true?agentStart(startSignal,slug):undefined;
    const spec: SpawnAgentSpec = {
      ...(startup?{onAgentStart:startup.finish,startSignal}:{}),
      ...(input.cwd !== undefined ? { cwd } : {}),
      slug,description,...(ctx.tools?.middleware?.currentOrigin().plugin&&ctx.tools.middleware.currentOrigin().plugin!=="engine"?{spawnedBy:ctx.tools.middleware.currentOrigin().plugin}:{}), role: type.name, goal: type.initialPrompt?type.initialPrompt.replaceAll("{{intent}}",prompt):prompt,
      ...(type.maxTurns ? { maxTurns: type.maxTurns } : {}), ...(type.autoCompactWindow ? { autoCompactWindow: type.autoCompactWindow } : {}),
      ...(type.permissionMode ? { permissionMode: type.permissionMode } : {}), ...(type.memory ? { memory: type.memory } : {}),
      ...(ctx.forkedSkill ? { forkedSkill: ctx.forkedSkill } : {}), ...(type.skills ? { skills: type.skills } : {}), ...(type.mcpServers ? { mcpServers: type.mcpServers } : {}),
      ...(type.isolation ? { isolation: type.isolation } : {}), ...(type.omitClaudeMd ? { omitClaudeMd: true } : {}),
      ...(effectiveModel ? { model: effectiveModel } : {}),
      ...(effort ? { effort } : {}), ...(hooks.length ? { hooks } : {}),
      ...(type.tools ? { tools: type.tools } : {}),
      ...(type.instructions ? { instructions: type.instructions } : {}),
      ...(type.systemPrompt?{systemPrompt:type.systemPrompt}:{}),
    };
    const background = backgroundAgentsAllowed(ctx.env ?? process.env) && (type.background === true || input["background"] !== false);
    try {
    const result = await ctx.spawnKingdom([spec], { signal: ctx.signal, detach: background, kingdomId: teamId, notify: background, ...(resumeSessions ? { resumeSessions } : {}) });
    if (/^(?:errore|team non avviato)/i.test(result)) return toolFailure(result);
    const started=startup?await startup.promise:undefined;
    if(started?.error)return toolFailure(started.error);
    if (!background) return result;
    for (const name of ["send_message", "list_agents", "agent_stop"]) ctx.tools?.promote?.(name);
    const output= `Agente "${slug}" (${type.name}) avviato in background: ${description}. `
      + `Riceverai una notifica quando finisce. Per scrivergli: send_message to="${slug}".`;
    return input.structured?{output,structuredContent:{agentId:slug,model:started&&'model'in started?started.model:model??ctx.modelContext?.model??""}}:output;
    }finally{startup?.close();startupController.abort();}
    }finally{pending.delete(slug);if(!pending.size)reservedNames.delete(reservationKey);}
  },
};

export const sendMessageTool: Tool = {
  name: "send_message",
  description:
    "Scrivi a un tuo sub agent o a un'altra sessione Talos della stessa cartella (come SendMessage di Claude Code). "
    + "Un agente al lavoro lo legge al prossimo passo; uno che ha finito riprende con tutto il suo contesto e il messaggio "
    + "come nuovo compito, e ricevi di nuovo una notifica quando finisce. `to` = nome dell'agente o id/nome della sessione da list_agents.",
  schema: {
    type: "object",
    properties: {
      to: { type: "string", description: "nome dell'agente o id della sessione" },
      message: { type: "string", description: "il messaggio" },
    },
    required: ["to", "message"],
  },
  handler: async (input, ctx) => {
    if (ctx.signal.aborted) return toolFailure("chiamata annullata");
    const to = trimmedField(input, "to");
    const draft = trimmedField(input, "message");
    if (!to || !draft) return toolFailure("send_message richiede to e message");
    const gated = await gateSessionSend(ctx.tools?.middleware, { to, text: draft, ...(ctx.kingdom?.self ? { agentId: ctx.kingdom.self } : {}) }, ctx.signal);
    if ("refused" in gated) return toolFailure("Messaggio fermato da una mod: " + gated.refused);
    const message = gated.text;
    const owned=teamsForSession(ctx.sessionId??""),matches=owned.flatMap(team=>team.members.filter(member=>member.slug===to||member.slug===memberSlug(to)).map(member=>({team,member})));
    if(matches.length>1)return toolFailure("Destinatario ambiguo fra squadre: "+to);
    if(matches[0])return messageAgent(ctx,matches[0].team,matches[0].member,message,"chi ti ha avviato",true);
    const channel = ctx.workspaceSession;
    const peer = channel?.peers().find((candidate) => candidate.id === to || candidate.sessionId === to || candidate.label === to);
    if (channel && peer) {
      try {
        const sent = channel.send(peer.id, message);
        return `inviato alla sessione ${peer.label} (${sent.id}): la legge al prossimo passo o si sveglia se e' ferma`;
      } catch (error) { return toolFailure((error as Error).message); }
    }
    const names = [...owned.flatMap(team=>team.members.map(member=>member.slug)), ...(channel?.peers().map((candidate) => candidate.label) ?? [])];
    return toolFailure(`destinatario sconosciuto: ${to}${names.length ? `; disponibili: ${names.join(", ")}` : "; nessun agente o sessione attiva"}`);
  },
};

export const listAgentsTool: Tool = {
  name: "list_agents",
  execution: "parallel",
  description: "Elenca i tuoi sub agent (stato, tipo, compito) e le altre sessioni Talos attive nella stessa cartella, con i nomi da usare in send_message.",
  schema: { type: "object", properties: {} },
  handler: async (_input, ctx) => {
    const agents = teamsForSession(ctx.sessionId??"").flatMap(team=>team.members).map((member) => ({
      name: member.slug, type: member.role, status: member.status ?? "queued",
      task: member.mandate.slice(0, 200), ...(member.summary ? { result: member.summary.slice(0, 300) } : {}),
      ...(member.error ? { error: member.error.slice(0, 300) } : {}),
    }));
    const sessions = (ctx.workspaceSession?.peers() ?? []).map((peer) => ({ id: peer.id, name: peer.label, state: peer.state, task: peer.task }));
    return JSON.stringify({ agents, sessions });
  },
};

export const agentStopTool: Tool = {
  name: "agent_stop",
  description: "Ferma un tuo sub agent che sta lavorando. Il lavoro gia' fatto resta; puoi riprenderlo con send_message.",
  schema: {
    type: "object",
    properties: { name: { type: "string", description: "nome dell'agente da list_agents" } },
    required: ["name"],
  },
  handler: async (input, ctx) => {
    const name = memberSlug(trimmedField(input, "name"));
    const matches=teamsForSession(ctx.sessionId??"").flatMap(team=>team.members.filter(member=>member.slug===name).map(member=>({team,member})));
    if(matches.length!==1)return toolFailure(`${matches.length?"agente ambiguo":"agente sconosciuto"}: ${name}`);
    const {team,member}=matches[0]!;
    if (memberSettled(member)&&!kingdomLive.has(team.id,member.slug)&&!kingdomLive.hasPendingWork(team.id,member.slug)&&!kingdomLive.resuming(team.id,member.slug)) return `${member.slug} ha gia' finito`;
    const outcome = kingdomLive.stop(team.id, member.slug);
    return outcome.ok ? `${member.slug} fermato` : toolFailure(outcome.error ?? "arresto non riuscito");
  },
};
