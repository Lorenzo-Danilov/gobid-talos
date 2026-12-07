import { contextLearningIdentity } from "../../src/gobidgroup/context-learning-identity.js";
import { contextProjectKey } from "../../src/gobidgroup/context-fabric.js";
import type { Extension } from "../../src/extensions/types.js";
import { runDeepSelfImprove } from "../../src/gobidgroup/context-feedback-loop.js";
import { formatPatternRanking } from "../../src/gobidgroup/context-pattern-explorer.js";
import { beginActivity } from "../../src/gobidgroup/activity-status.js";

// Estensione: AUTO-MIGLIORAMENTO DEEP del Memory OS come tool.
//
// Non solo ottimizzazione KPI single-path: questo tool esplora in PROFONDITA'
// lo spazio di configurazione del context (pesi dello scorer + soglie di tier)
// generando pattern in modo deterministico (preset architetturali + perturbazioni
// deterministiche + greedy + restart multi-start), li valuta TUTTI compilando
// davvero dagli store reali, e CLASSIFICA le migliorie in una lista ordinata.
//
// Adotta la best, la fonde nella baseline appresa (apprendimento cumulativo
// cross-turno) e ritorna la classifica completa. Read-only sui contenuti, scrive
// solo la baseline del tuner (<storeId>.tuner.json) e in modalita' dry-run nulla.
//
// Il motore vive in src/gobidgroup (context-pattern-explorer + context-feedback-loop,
// gia' testato): qui lo si ESPONE al modello come tool, accanto agli altri.
const ext: Extension = (api) => {
  api.registerTool({
    name: "self_improve_deep",
    description:
      "Auto-miglioramento DEEP del Memory OS: esplora in profondita' lo spazio di " +
      "configurazione del context (pesi scorer + soglie tier) generando MOLTI pattern " +
      "con preset, perturbazioni e restart deterministici; li valuta " +
      "tutti compilando dagli store reali, CLASSIFICA le migliorie in lista ordinata, " +
      "adotta la migliore e la apprende (baseline cumulativa). Non solo il KPI vincente: " +
      "ritorna la mappa completa delle migliorie con delta su baseline e guadagno sul greedy. " +
      "Args: userText (query del turno), scope (baseline del progetto), " +
      "perturbations (n. perturbazioni, default 8), persist (default false: solo valutazione), top (righe in classifica).",
    schema: {
      type: "object",
      properties: {
        userText: {
          type: "string",
          description: "Testo/query del turno corrente da cui derivare i candidati di contesto.",
        },
        scope: {
          type: "string",
          description: "Chiave logica della baseline appresa (default: scope del runtime).",
        },
        storeId: {
          type: "string",
          description: "Id del file baseline (default: identita del progetto del runtime).",
        },
        perturbations: {
          type: "number", minimum: 0, maximum: 64,
          description: "Quante perturbazioni deterministiche generare (default 8, massimo 64).",
        },
        now: { type: "number", description: "Orologio in millisecondi solo per prove riproducibili; default: ora reale." },
        seed: {
          type: "number",
          description: "Seed del PRNG per riproducibilita' (default 24301).",
        },
        persist: {
          type: "boolean",
          description: "Scrive la baseline solo con true; default false. Il punteggio interno non misura la riuscita dei task.",
        },
        top: {
          type: "number",
          description: "Quante righe di classifica mostrare (default tutte).",
        },
      },
    },
    handler: async (input, ctx) => {
      const dir = ctx.sessionDir || `${ctx.cwd}/.talos`;
      const sid = ctx.sessionId || "self-improve-run";
      const identity = ctx.contextLearning ?? contextLearningIdentity(ctx.cwd);
      const storeId = String(input["storeId"] ?? identity.storeId).trim() || identity.storeId;
      const scope = String(input["scope"] ?? identity.scope).trim() || identity.scope;
      const userText =
        String(input["userText"] ?? "").trim() ||
        "migliora l'architettura del context del Memory OS: recupera decisioni e task aperti";
      const perturbations = Number.isFinite(Number(input["perturbations"]))
        ? Math.min(64, Math.max(0, Math.floor(Number(input["perturbations"]))))
        : 8;
      const seed = Number.isFinite(Number(input["seed"])) ? Number(input["seed"]) : 24301;
      const persist = input["persist"] === true;
      const top = Number.isFinite(Number(input["top"])) ? Math.max(1, Math.floor(Number(input["top"]))) : undefined;

      const now = typeof input["now"] === "number" && Number.isFinite(input["now"]) ? input["now"] : Date.now();
      if (ctx.signal.aborted) return { output: "valutazione annullata", isError: true };
      if (persist && !(await ctx.confirm("self_improve_deep", "Aggiorna baseline " + storeId + "/" + scope))) return { output: "baseline non modificata", isError: true };

      if (ctx.signal.aborted) return { output: "valutazione annullata", isError: true };

      // Accende l'indicatore "auto-miglioramento" nella status line per tutta la
      // durata dell'esplorazione. Spento nel finally, anche su errore.
      const endActivity = beginActivity("improve", `auto-miglioramento (${scope})`);

      try {
        const { ranking, compiled, baseline } = await runDeepSelfImprove(
          { sessionDir: dir, scopeId: ctx.roomStoreId ?? sid, projectKey: contextProjectKey(ctx.cwd), userText, now },
          { dir, storeId, scope, seed, perturbations, persist },
        );

        const head = [
          `auto-miglioramento DEEP eseguito (scope=${scope}, store=${storeId}, persist=${persist})`,
          `pack: tokensUsed=${compiled.tokensUsed} selected=${compiled.selected.length}`,
          `baseline appresa: observations=${baseline.observations} bestScore=${baseline.bestScore}`,
          "",
        ].join("\n");

        return { output: head + formatPatternRanking(ranking, top ? { top } : undefined),
          structuredContent: { storeId, scope, memoryScopeId: ctx.roomStoreId ?? sid, now, persist, perturbations } };
      } catch (err) {
        return { output: `self_improve_deep: errore durante l'esplorazione: ${(err as Error).message}`, isError: true };
      } finally {
        endActivity();
      }
    },
  });

  api.log("estensione self-improve-deep caricata (tool self_improve_deep)");
};

export default ext;
