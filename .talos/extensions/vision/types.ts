// Tipi locali adattabili per l'editor della Vision di un task.
//
// CONFINE: questi sono i tipi lato UI dell'estensione. La forma canonica della
// Vision e' di competenza del vassallo `vision-schema`; finche' non e' pronta
// qui esiste un fallback locale. L'allineamento ai tipi reali avviene in un
// unico punto (vedi adapter in schema-adapter.ts) per non disperdere il cambio.

// Una singola funzionalita' prevista dalla Vision.
export interface VisionFeature {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  // Priorita' indicativa: piu' basso = piu' importante.
  readonly priority?: number;
}

// Riferimento a un asset di esempio caricato (immagine, mockup, documento).
// Il contenuto reale e la persistenza sono di competenza di `asset-store`;
// qui teniamo solo il riferimento restituito dallo store.
export interface VisionAssetRef {
  readonly id: string;
  readonly name: string;
  // MIME type, se noto (es. image/png, application/pdf).
  readonly mime?: string;
  // Path/URI sorgente locale fornito dall'utente prima del caricamento.
  readonly source?: string;
  // Dimensione in byte, se nota.
  readonly size?: number;
}

// La Vision completa di un task in forma editabile.
export interface VisionDraft {
  // Identificativo del task a cui la Vision si riferisce.
  readonly taskId: string;
  // Titolo sintetico della Vision.
  readonly title: string;
  // Obiettivo finale: lo stato di arrivo desiderato.
  readonly finalGoal: string;
  // Valore: perche' questo task conta, beneficio atteso.
  readonly value: string;
  // Funzionalita' previste.
  readonly features: readonly VisionFeature[];
  // Asset di esempio allegati.
  readonly assets: readonly VisionAssetRef[];
  // Metadati di tracciamento.
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

// Stato vuoto per iniziare una nuova Vision.
export function emptyVision(taskId: string): VisionDraft {
  return {
    taskId,
    title: "",
    finalGoal: "",
    value: "",
    features: [],
    assets: [],
  };
}
