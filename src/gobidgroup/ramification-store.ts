import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  createRoadmap,
  type Outcome,
  type Roadmap,
} from "./ramification.js";


const VERSION = 1;

interface Persisted {
  readonly version: number;
  readonly roadmap: Roadmap;
}

function isRoadmap(value: unknown): value is Roadmap {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<Roadmap>;
  return typeof candidate.goal === "string"
    && Array.isArray(candidate.branches)
    && Array.isArray(candidate.log)
    && typeof candidate.nodes === "object"
    && candidate.nodes !== null;
}

export class RamificationStore {
  private roadmap: Roadmap | null = null;

  private constructor(private readonly file: string) {}

  static open(sessionDir: string, scope: string): RamificationStore {
    const nome = String(scope || "default").replace(/[^A-Za-z0-9_.-]+/g, "-").slice(0, 80) || "default";
    const store = new RamificationStore(join(sessionDir, `${nome}.ramification.json`));
    if (existsSync(store.file)) {
      try {
        const raw = JSON.parse(readFileSync(store.file, "utf8")) as Partial<Persisted>;
        if (raw && isRoadmap(raw.roadmap)) {
          const salvato = raw.roadmap;
          store.roadmap = {
            ...salvato,
            proposals: Array.isArray(salvato.proposals) ? salvato.proposals : [],
            crosstalk: Array.isArray(salvato.crosstalk) ? salvato.crosstalk : [],
          };
        }
      } catch {
      }
    }
    return store;
  }

  has(): boolean {
    return this.roadmap !== null;
  }

  current(): Roadmap | null {
    return this.roadmap;
  }

  create(input: {
    readonly goal: string;
    readonly acceptance?: readonly string[];
    readonly founders?: readonly string[];
    readonly at: number;
  }): { readonly ok: boolean; readonly reason: string; readonly roadmap: Roadmap | null } {
    if (this.roadmap) {
      return { ok: false, reason: "esiste gia' un piano a rami per questa conversazione", roadmap: this.roadmap };
    }
    this.roadmap = createRoadmap(input);
    this.persist();
    return { ok: true, reason: "", roadmap: this.roadmap };
  }

  apply(operazione: (roadmap: Roadmap) => Outcome): { readonly ok: boolean; readonly reason: string; readonly roadmap: Roadmap | null } {
    if (!this.roadmap) return { ok: false, reason: "nessun piano a rami: creane uno prima", roadmap: null };
    const esito = operazione(this.roadmap);
    if (!esito.ok) {
      this.roadmap = esito.roadmap;
      this.persist();
      return { ok: false, reason: esito.reason, roadmap: this.roadmap };
    }
    this.roadmap = esito.roadmap;
    this.persist();
    return { ok: true, reason: "", roadmap: this.roadmap };
  }

  private persist(): void {
    if (!this.roadmap) return;
    const payload: Persisted = { version: VERSION, roadmap: this.roadmap };
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(payload, null, 2) + "\n", "utf8");
  }
}
