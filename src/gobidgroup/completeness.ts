import type { Harness } from "../core/bootstrap.js";


export interface CompletenessVerdict {
  readonly complete: boolean;
  readonly missing: readonly string[];
  readonly uncertain?: boolean;
  readonly reason?: string;
}

export function completenessEnabled(env: NodeJS.ProcessEnv): boolean {
  const v = (env["TALOS_COMPLETENESS"] ?? "").trim().toLowerCase();
  return !(v === "0" || v === "off" || v === "false" || v === "no");
}

export function completenessRounds(env: NodeJS.ProcessEnv): number {
  const n = Number(env["TALOS_COMPLETENESS_ROUNDS"]);
  return Number.isInteger(n) && n >= 0 ? n : 2;
}

const CRITIC_SYSTEM = `# Critico di completezza
INDICE
1 = goal
2 = consegna
3 = mancante

DEFINIZIONI
@goal[reale]: l'obiettivo VERO dell'utente, non il piano svolto
@consegna[criterio]: completa = funzionante e utilizzabile come chiesto (es. una SaaS: dati, auth, CRUD, UI, flussi base)
@mancante[regola]: elenca SOLO pezzi ESSENZIALI assenti; niente perfezionismo, niente nice-to-have
@rigore[bilancia]: se la consegna soddisfa il goal nella sostanza, complete=true

RELAZIONI
@R1: @goal[reale] -> @consegna[criterio]  [ misura la consegna sul goal vero ]
@R2: @consegna[criterio] -> @mancante[regola]  [ elenca solo l'essenziale assente ]

OUTPUT: SOLO JSON {"complete": bool, "missing": [stringhe brevi]}. Niente prosa, niente markdown.`;

export async function judgeCompleteness(opts: {
  readonly harness: Harness;
  readonly goal: string;
  readonly evidence: string;
  readonly signal: AbortSignal;
}): Promise<CompletenessVerdict> {
  const { harness, goal, evidence, signal } = opts;
  const resolved = harness.providers.resolve(harness.config.model);
  if (!resolved) return unknownVerdict("provider del critico non disponibile");
  const user = `GOAL dell'utente:\n${goal}\n\nLAVORO SVOLTO (sintesi + attivita):\n${evidence}\n\n` +
    `Manca qualcosa di ESSENZIALE per consegnare il goal in modo completo e funzionante? ` +
    `Rispondi SOLO JSON {"complete": bool, "missing": [...]}.`;
  try {
    const res = await resolved.provider.complete({
      system: CRITIC_SYSTEM,
      messages: [{ role: "user", content: [{ type: "text", text: user }] }],
      tools: [],
      model: resolved.modelId,
      maxTokens: harness.config.maxTokens,
      signal,
      sessionId: `completeness-${harness.session.id}`,
    });
    return parseVerdict(res.text);
  } catch (error) {
    return unknownVerdict(`verifica non riuscita: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function parseVerdict(text: string): CompletenessVerdict {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return unknownVerdict("risposta del critico non strutturata");
  try {
    const raw = JSON.parse(m[0]) as { complete?: unknown; missing?: unknown };
    const missing = Array.isArray(raw.missing) ? raw.missing.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 12) : [];
    if (raw.complete === true && missing.length === 0) return { complete: true, missing: [] };
    if (raw.complete === false) {
      return { complete: false, missing: missing.length ? missing : ["criteri di consegna non dimostrati"] };
    }
    return unknownVerdict("il critico non ha espresso un verdetto booleano");
  } catch {
    return unknownVerdict("JSON del critico non valido");
  }
}

function unknownVerdict(reason: string): CompletenessVerdict {
  return { complete: false, missing: [], uncertain: true, reason };
}

export function buildCompletenessSteer(goal: string, missing: readonly string[]): string {
  return `[GOBIDGROUP_COMPLETEZZA]
INDICE
1 = goal
2 = mancante
3 = azione

DEFINIZIONI
@goal[reale]: "${goal.replace(/"/g, "'").slice(0, 200)}"
@mancante[pezzi]: ${missing.map((m, i) => `(${i + 1}) ${m}`).join(" ; ")}
@azione[continua]: NON ti fermi al piano gia' fatto; il goal non e' "ho creato i gruppi" ma "ho consegnato la cosa completa"

RELAZIONI
@R1: @mancante[pezzi] -> @azione[continua]  [ pianifica e COSTRUISCI i pezzi mancanti ]
@R2: @azione[continua] -> @goal[reale]  [ finche' la consegna soddisfa il goal vero ]

OUTPUT: crea altri gruppi/attivita e realizza i pezzi mancanti elencati, poi illuminali. Vai fino a una consegna completa e funzionante, non fermarti al primo piano.`;
}
