import type { Tool, ToolContext, ToolHandlerOutput } from "../core/types.js";
import { randomUUID } from "node:crypto";

import { requestAnswer, type UserAnswer as Answer } from "../core/user-input.js";

function questionResult(result: Answer, question: string, required: boolean): ToolHandlerOutput {
  const labels = {
    unavailable: "L'host non dispone di un canale per le domande.",
    unanswered: "L'utente non ha risposto alla domanda.",
    skipped: "L'utente ha saltato la domanda.",
    cancelled: "La richiesta e' stata interrotta.",
    failed: "Il canale delle domande ha restituito un errore.",
  };
  if (result.status === "chat") return {
    output: "L'utente vuole parlarne in chat invece di scegliere una risposta. Non eseguire il lavoro che dipende da questa domanda: "
      + "concludi il turno spiegando in breve il punto da decidere e le alternative, poi attendi il suo messaggio.",
    structuredContent: { ...result, question, required },
  };
  const output = result.status === "answered" ? `risposta utente: ${result.answer}`
    : `${labels[result.status]} ${required
      ? "L'informazione necessaria resta mancante: non inventare una risposta e non eseguire il lavoro che ne dipende. Prosegui con il lavoro indipendente e segnala cosa resta da chiarire."
      : "Per questa preferenza facoltativa puoi scegliere un valore ragionevole, reversibile e dichiarato."} L'assenza di risposta non e' un consenso.`;
  return {
    output,
    structuredContent: { ...result, question, required },
    ...(result.status !== "answered" && (required || result.status === "cancelled") ? { isError: true } : {}),
  };
}

export const askUserTool: Tool = {
  name: "ask_user",
  description: "Chiedi all'utente un requisito mancante o una decisione che cambia il risultato. "
    + "Risposta libera o scelta tra options. Se l'host lo consente non blocca: ricevi subito la conferma dell'invio, "
    + "prosegui col lavoro indipendente e la risposta arriva dopo come messaggio dell'utente. "
    + "required=true (default) mantiene esplicito il blocco se manca la risposta; "
    + "usa required=false solo per preferenze facoltative con un default reversibile. Prima controlla il contesto disponibile. "
    + "Disponibile anche ai collaboratori; le domande dello stesso host vengono mostrate una alla volta.",
  schema: {
    type: "object",
    properties: {
      question: { type: "string", description: "domanda breve e autosufficiente, con il motivo della scelta" },
      options: { type: "array", items: { type: "string" }, maxItems: 8, description: "di norma circa tre risposte plausibili: brevi, concrete, mutuamente esclusive (salvo multiple=true), senza ripetere la domanda. Non aggiungere \"altro\", \"nessuna delle precedenti\", \"salta\" o \"parliamone\": l'interfaccia offre sempre risposta libera, salto della domanda e discussione in chat" },
      multiple: { type: "boolean", default: false, description: "true se l'utente puo' sceglierne piu' di una fra options (non esclusive); le scelte arrivano insieme, separate da punto e virgola" },
      required: { type: "boolean", default: true, description: "false solo per una preferenza facoltativa; mai per chiedere un'autorizzazione" },
    },
    required: ["question"],
  },
  handler: async (input, ctx) => {
    const invalid = (output: string): ToolHandlerOutput => ({ isError: true, output });
    if (typeof input["question"] !== "string" || !input["question"].trim()) return invalid("errore: question deve essere una domanda non vuota");
    if (input["required"] !== undefined && typeof input["required"] !== "boolean") return invalid("errore: required deve essere booleano");
    if (input["multiple"] !== undefined && typeof input["multiple"] !== "boolean") return invalid("errore: multiple deve essere booleano");
    const rawOptions = input["options"];
    if (rawOptions !== undefined && (!Array.isArray(rawOptions) || rawOptions.length > 8
      || rawOptions.some((option) => typeof option !== "string" || !option.trim()))) {
      return invalid("errore: options deve contenere al massimo 8 stringhe non vuote");
    }
    const options = (rawOptions as string[] | undefined)?.map((option) => option.trim());
    if (options && new Set(options).size !== options.length) return invalid("errore: options contiene scelte duplicate");
    const question = input["question"].trim();
    const required = input["required"] !== false, multiple = input["multiple"] === true && (options?.length ?? 0) > 1;
    if (ctx.askLater && !ctx.kingdom && !ctx.signal.aborted) {
      ctx.askLater(question, options?.length ? options : undefined, ...(multiple ? [{ multiple }] : []));
      return {
        output: "Domanda inviata all'utente. Non attendere la risposta: prosegui con il lavoro che non ne dipende. "
          + "La risposta arrivera' come messaggio dell'utente, anche in un turno successivo. "
          + (required
            ? "Non inventarla e non eseguire il lavoro che ne dipende; se non resta altro da fare, concludi il turno dicendo cosa aspetti."
            : "Per questa preferenza facoltativa puoi procedere con un valore ragionevole e reversibile, dichiarandolo, e adeguarti alla risposta quando arriva."),
        structuredContent: { status: "pending", question, required, questionId: randomUUID(), actor: "main",
          teamId: null, taskIds: ctx.planTasks ?? [], sessionId: ctx.sessionId ?? null },
      };
    }
    const shownQuestion = ctx.kingdom?.self ? `[${ctx.kingdom.self}] ${question}` : question;
    const result: Answer = ctx.signal.aborted ? { status: "cancelled" }
      : ctx.ask ? await requestAnswer(ctx.ask, shownQuestion, options?.length ? options : undefined, ctx.signal, multiple)
        : { status: "unavailable" };
    const response = questionResult(result, question, required);
    return { ...response, structuredContent: { ...response.structuredContent, questionId: randomUUID(),
      actor: ctx.kingdom?.self ?? "main", teamId: ctx.kingdom?.id ?? null,
      taskIds: ctx.planTasks ?? [], sessionId: ctx.sessionId ?? null } };
  },
};
