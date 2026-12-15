export type Category =
  | "auth"
  | "data-model"
  | "crud"
  | "ui"
  | "api"
  | "observability"
  | "security"
  | "billing"
  | "testing"
  | "docs"
  | "deployment"
  | (string & {});

export type Importance = "must" | "should" | "nice";

export interface Competitor {
  readonly id: string;
  readonly name: string;
  readonly domain: string;
  readonly summary: string;
  readonly features: readonly string[];
  readonly reference?: string;
}

export interface BestPractice {
  readonly id: string;
  readonly title: string;
  readonly category: Category;
  readonly domain: string;
  readonly importance: Importance;
  readonly expectation: string;
  readonly adoptedBy?: readonly string[];
  readonly reference?: string;
}

export interface MarketStandard {
  readonly domain: string;
  readonly practices: readonly BestPractice[];
  readonly competitors: readonly Competitor[];
}

export interface ComparisonVerdict {
  readonly domain: string;
  readonly score: number;
  readonly met: readonly BestPractice[];
  readonly gaps: readonly BestPractice[];
  readonly extras: readonly string[];
  readonly summary: string;
}


const COMPETITORS: readonly Competitor[] = [
  {
    id: "stripe",
    name: "Stripe",
    domain: "billing",
    summary: "Piattaforma di pagamenti con API-first, idempotenza e webhook robusti.",
    features: ["billing.subscriptions", "billing.idempotency", "billing.webhooks", "api.versioning", "docs.api-reference"],
    reference: "https://stripe.com/docs",
  },
  {
    id: "auth0",
    name: "Auth0",
    domain: "auth",
    summary: "Identity provider con OAuth2/OIDC, MFA e gestione sessioni.",
    features: ["auth.oauth2", "auth.mfa", "auth.sessions", "auth.rbac", "security.token-rotation"],
    reference: "https://auth0.com/docs",
  },
  {
    id: "clerk",
    name: "Clerk",
    domain: "auth",
    summary: "Auth as-a-service con UI components pronte e gestione utenti.",
    features: ["auth.oauth2", "auth.mfa", "auth.sessions", "ui.prebuilt-components"],
    reference: "https://clerk.com/docs",
  },
  {
    id: "supabase",
    name: "Supabase",
    domain: "saas-backend",
    summary: "Backend open-source: Postgres, auth, storage, realtime, RLS.",
    features: ["auth.oauth2", "data-model.relational", "crud.rest", "crud.realtime", "security.row-level"],
    reference: "https://supabase.com/docs",
  },
  {
    id: "vercel",
    name: "Vercel",
    domain: "deployment",
    summary: "Piattaforma di deploy con preview, edge e osservabilita' integrata.",
    features: ["deployment.preview", "deployment.edge", "observability.logs", "observability.analytics"],
    reference: "https://vercel.com/docs",
  },
  {
    id: "datadog",
    name: "Datadog",
    domain: "observability",
    summary: "Osservabilita' end-to-end: metriche, tracing, log correlati e alert.",
    features: ["observability.metrics", "observability.tracing", "observability.logs", "observability.alerts"],
    reference: "https://docs.datadoghq.com",
  },
  {
    id: "linear",
    name: "Linear",
    domain: "saas-b2b",
    summary: "SaaS B2B con UX rapida, keyboard-first, API GraphQL e webhooks.",
    features: ["ui.keyboard-first", "ui.optimistic", "api.graphql", "billing.subscriptions", "docs.api-reference"],
    reference: "https://linear.app/docs",
  },
];


const PRACTICES: readonly BestPractice[] = [
  { id: "auth.oauth2", title: "OAuth2/OIDC login", category: "auth", domain: "auth", importance: "must",
    expectation: "Login federato (Google/GitHub) via OAuth2/OIDC, non solo password.", adoptedBy: ["auth0", "clerk", "supabase"] },
  { id: "auth.mfa", title: "Multi-factor auth", category: "auth", domain: "auth", importance: "should",
    expectation: "Secondo fattore (TOTP/WebAuthn) opzionale per gli account.", adoptedBy: ["auth0", "clerk"] },
  { id: "auth.sessions", title: "Gestione sessioni sicura", category: "auth", domain: "auth", importance: "must",
    expectation: "Sessioni con scadenza, refresh e revoca; cookie httpOnly/secure.", adoptedBy: ["auth0", "clerk", "supabase"] },
  { id: "auth.rbac", title: "Ruoli e permessi (RBAC)", category: "security", domain: "auth", importance: "should",
    expectation: "Controllo accessi basato su ruoli per le risorse protette.", adoptedBy: ["auth0"] },
  { id: "security.token-rotation", title: "Rotazione dei token", category: "security", domain: "auth", importance: "should",
    expectation: "Refresh token a rotazione con rilevamento riuso.", adoptedBy: ["auth0"] },
  { id: "security.row-level", title: "Row-level security", category: "security", domain: "saas-backend", importance: "should",
    expectation: "Isolamento dei dati per tenant/utente a livello di riga.", adoptedBy: ["supabase"] },

  { id: "data-model.relational", title: "Modello dati relazionale", category: "data-model", domain: "saas-backend", importance: "must",
    expectation: "Schema normalizzato con vincoli e relazioni esplicite.", adoptedBy: ["supabase"] },
  { id: "crud.rest", title: "API CRUD REST", category: "crud", domain: "saas-backend", importance: "must",
    expectation: "Operazioni CRUD complete via REST con paginazione e filtri.", adoptedBy: ["supabase"] },
  { id: "crud.realtime", title: "Aggiornamenti realtime", category: "crud", domain: "saas-backend", importance: "nice",
    expectation: "Subscribe alle modifiche dei dati (websocket/SSE).", adoptedBy: ["supabase"] },

  { id: "api.versioning", title: "Versionamento API", category: "api", domain: "api", importance: "should",
    expectation: "API versionata con politica di deprecazione chiara.", adoptedBy: ["stripe"] },
  { id: "api.graphql", title: "API GraphQL", category: "api", domain: "api", importance: "nice",
    expectation: "Endpoint GraphQL tipizzato per query flessibili.", adoptedBy: ["linear"] },

  { id: "ui.prebuilt-components", title: "Componenti UI pronti", category: "ui", domain: "ui", importance: "nice",
    expectation: "Componenti riusabili e accessibili per i flussi comuni.", adoptedBy: ["clerk"] },
  { id: "ui.keyboard-first", title: "Navigazione keyboard-first", category: "ui", domain: "ui", importance: "nice",
    expectation: "Scorciatoie da tastiera per le azioni principali.", adoptedBy: ["linear"] },
  { id: "ui.optimistic", title: "UI ottimistica", category: "ui", domain: "ui", importance: "nice",
    expectation: "Aggiornamenti ottimistici con rollback su errore.", adoptedBy: ["linear"] },

  { id: "billing.subscriptions", title: "Abbonamenti ricorrenti", category: "billing", domain: "billing", importance: "must",
    expectation: "Piani/abbonamenti con prove, upgrade/downgrade e proration.", adoptedBy: ["stripe", "linear"] },
  { id: "billing.idempotency", title: "Idempotenza dei pagamenti", category: "billing", domain: "billing", importance: "must",
    expectation: "Chiavi di idempotenza per evitare doppi addebiti.", adoptedBy: ["stripe"] },
  { id: "billing.webhooks", title: "Webhook affidabili", category: "billing", domain: "billing", importance: "should",
    expectation: "Webhook firmati con retry e gestione degli eventi duplicati.", adoptedBy: ["stripe"] },

  { id: "observability.logs", title: "Log strutturati", category: "observability", domain: "observability", importance: "must",
    expectation: "Log strutturati e ricercabili con correlazione richiesta.", adoptedBy: ["vercel", "datadog"] },
  { id: "observability.metrics", title: "Metriche", category: "observability", domain: "observability", importance: "should",
    expectation: "Metriche di sistema e business esportate.", adoptedBy: ["datadog"] },
  { id: "observability.tracing", title: "Tracing distribuito", category: "observability", domain: "observability", importance: "should",
    expectation: "Tracce distribuite end-to-end fra servizi.", adoptedBy: ["datadog"] },
  { id: "observability.alerts", title: "Alerting", category: "observability", domain: "observability", importance: "should",
    expectation: "Alert su soglie e anomalie con notifiche.", adoptedBy: ["datadog"] },
  { id: "observability.analytics", title: "Analytics d'uso", category: "observability", domain: "observability", importance: "nice",
    expectation: "Analisi d'uso e performance per le pagine/endpoint.", adoptedBy: ["vercel"] },

  { id: "deployment.preview", title: "Deploy di preview", category: "deployment", domain: "deployment", importance: "should",
    expectation: "Ambiente di anteprima per ogni branch/PR.", adoptedBy: ["vercel"] },
  { id: "deployment.edge", title: "Esecuzione edge", category: "deployment", domain: "deployment", importance: "nice",
    expectation: "Distribuzione su edge per bassa latenza globale.", adoptedBy: ["vercel"] },

  { id: "testing.automated", title: "Test automatici", category: "testing", domain: "*", importance: "must",
    expectation: "Suite di test automatici (unit/integration) nella CI." },
  { id: "docs.api-reference", title: "Documentazione API", category: "docs", domain: "*", importance: "should",
    expectation: "Reference API completo con esempi.", adoptedBy: ["stripe", "linear"] },
];


const IMPORTANCE_WEIGHT: Record<Importance, number> = { must: 3, should: 2, nice: 1 };

function normKey(s: string): string {
  return s.trim().toLowerCase();
}

function appliesToDomain(p: BestPractice, domain: string): boolean {
  return p.domain === "*" || normKey(p.domain) === normKey(domain);
}

export class KnowledgeBase {
  private readonly competitors: readonly Competitor[];
  private readonly practices: readonly BestPractice[];

  constructor(opts?: {
    readonly competitors?: readonly Competitor[];
    readonly practices?: readonly BestPractice[];
  }) {
    this.competitors = opts?.competitors ?? COMPETITORS;
    this.practices = opts?.practices ?? PRACTICES;
  }

  static default(): KnowledgeBase {
    return new KnowledgeBase();
  }


  allCompetitors(): readonly Competitor[] {
    return this.competitors;
  }

  competitor(id: string): Competitor | undefined {
    return this.competitors.find((c) => normKey(c.id) === normKey(id));
  }

  competitorsByDomain(domain: string): readonly Competitor[] {
    return this.competitors.filter((c) => normKey(c.domain) === normKey(domain));
  }


  allPractices(): readonly BestPractice[] {
    return this.practices;
  }

  practice(id: string): BestPractice | undefined {
    return this.practices.find((p) => normKey(p.id) === normKey(id));
  }

  practicesByDomain(domain: string): readonly BestPractice[] {
    return this.practices.filter((p) => appliesToDomain(p, domain));
  }

  practicesByCategory(category: Category): readonly BestPractice[] {
    return this.practices.filter((p) => normKey(p.category) === normKey(String(category)));
  }

  domains(): readonly string[] {
    const set = new Set<string>();
    for (const c of this.competitors) set.add(c.domain);
    for (const p of this.practices) if (p.domain !== "*") set.add(p.domain);
    return [...set].sort();
  }


  marketStandard(domain: string): MarketStandard {
    return {
      domain,
      practices: this.practicesByDomain(domain),
      competitors: this.competitorsByDomain(domain),
    };
  }


  compareToMarket(domain: string, outputFeatures: readonly string[]): ComparisonVerdict {
    const standard = this.practicesByDomain(domain);
    const have = outputFeatures.map(normKey);

    const matches = (p: BestPractice): boolean =>
      have.some((f) =>
        f === normKey(p.id) ||
        f.includes(normKey(p.id)) ||
        normKey(p.id).includes(f) ||
        f.includes(normKey(p.title)) ||
        normKey(p.title).includes(f));

    const met: BestPractice[] = [];
    const gaps: BestPractice[] = [];
    for (const p of standard) (matches(p) ? met : gaps).push(p);

    const matchedIds = new Set(met.map((p) => normKey(p.id)));
    const matchedTitles = met.map((p) => normKey(p.title));
    const extras = outputFeatures.filter((f) => {
      const nf = normKey(f);
      if (matchedIds.has(nf)) return false;
      return !met.some((p) =>
        nf.includes(normKey(p.id)) || normKey(p.id).includes(nf) ||
        nf.includes(normKey(p.title)) || matchedTitles.some((t) => t.includes(nf)));
    });

    const totWeight = standard.reduce((s, p) => s + IMPORTANCE_WEIGHT[p.importance], 0);
    const metWeight = met.reduce((s, p) => s + IMPORTANCE_WEIGHT[p.importance], 0);
    const score = totWeight === 0 ? 100 : Math.round((metWeight / totWeight) * 100);

    const order: Record<Importance, number> = { must: 0, should: 1, nice: 2 };
    const sortedGaps = [...gaps].sort((a, b) => order[a.importance] - order[b.importance]);

    return {
      domain,
      score,
      met,
      gaps: sortedGaps,
      extras,
      summary: buildComparisonSummary(domain, score, met, sortedGaps, extras),
    };
  }
}

function buildComparisonSummary(
  domain: string,
  score: number,
  met: readonly BestPractice[],
  gaps: readonly BestPractice[],
  extras: readonly string[],
): string {
  const lines: string[] = [];
  lines.push(`@confronto[${domain}]: score=${score}/100, coperte=${met.length}, gap=${gaps.length}, extra=${extras.length}`);
  if (gaps.length) {
    const mustGaps = gaps.filter((g) => g.importance === "must");
    if (mustGaps.length) {
      lines.push(`@gap[critici]: ${mustGaps.map((g) => g.title).join(" ; ")}`);
    }
    lines.push(`@gap[tutti]: ${gaps.map((g) => `${g.title}(${g.importance})`).join(" ; ")}`);
  } else {
    lines.push(`@gap[nessuno]: output allineato allo standard del dominio`);
  }
  if (extras.length) lines.push(`@extra[oltre_standard]: ${extras.join(" ; ")}`);
  return lines.join("\n");
}

export const knowledgeBase = KnowledgeBase.default();
