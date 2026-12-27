import { BUILTIN_COMMANDS, type BuiltinCommand, type CommandCategory } from "./commands.js";

export type OutputKind = "navigable" | "static" | "transient" | "none";

export type OutputMechanism =
  | "panel"
  | "notice"
  | "picker"
  | "multi-level-picker"
  | "live-viewer"
  | "fold"
  | "inline-text"
  | "action";

export interface CommandOutputEntry {
  readonly name: string;
  readonly category: CommandCategory;
  readonly output: OutputKind;
  readonly mechanism: OutputMechanism;
  readonly argDependent: boolean;
  readonly longOutput: boolean;
  readonly note: string;
}

const ENTRIES: readonly CommandOutputEntry[] = [
  {name:"voult",category:"sistema",output:"navigable",mechanism:"panel",argDependent:false,longOutput:false,note:"Vault cifrato privato del progetto; valori inseriti nel pannello, fuori dalla chat"},
  ...["workspace", "add-dir", "remove-dir", "cd"].map(name => ({ name, category: "sistema" as const, output: "navigable" as const, mechanism: "panel" as const, argDependent: true, longOutput: true, note: "Gestione del progetto e delle directory del workspace con consenso" })),
  { name: "setup", category: "sistema", output: "navigable", mechanism: "panel", argDependent: false, longOutput: true, note: "Configurazione guidata di provider, modello, aspetto e istruzioni del progetto" },
  {"name": "feedback", "category": "sistema", "output": "navigable", "mechanism": "panel", "argDependent": true, "longOutput": true, "note": "Modulo di segnalazione con descrizione e invio esplicito"},
  {"name": "import", "category": "sessione", "output": "navigable", "mechanism": "panel", "argDependent": true, "longOutput": true, "note": "Selezione sorgente e conversazioni con caricamento a pagine"},
  {"name": "hook", "category": "sistema", "output": "navigable", "mechanism": "panel", "argDependent": true, "longOutput": true, "note": "Gestione hook, wizard e dettagli nello stesso pannello"},
  { name: "enterprise", category: "sistema", output: "navigable", mechanism: "panel", argDependent: true, longOutput: true, note: "regole aziendali, flussi e integrazioni nello stesso pannello" },
  { name: "integrations", category: "sistema", output: "navigable", mechanism: "panel", argDependent: true, longOutput: true, note: "applicazioni collegate, mappa dei passi ed esecuzioni" },
  {"name": "sandbox", "category": "sistema", "output": "navigable", "mechanism": "panel", "argDependent": true, "longOutput": true, "note": "Regolazione isolamento, rete e credenziali"},
  {"name": "permissions", "category": "sistema", "output": "navigable", "mechanism": "panel", "argDependent": true, "longOutput": true, "note": "Editor delle regole allow, ask e deny"},
  {"name": "goal", "category": "attivita", "output": "navigable", "mechanism": "panel", "argDependent": true, "longOutput": true, "note": "Gestione obiettivo, stato, pausa e ripresa"},
  {"name": "loop", "category": "attivita", "output": "navigable", "mechanism": "panel", "argDependent": true, "longOutput": true, "note": "Gestione pianificazioni e consegne persistenti"},
  {"name": "monitor", "category": "attivita", "output": "navigable", "mechanism": "panel", "argDependent": true, "longOutput": true, "note": "Monitor attivi, risultati e arresto"},
  {"name": "mcp-tasks", "category": "sessione", "output": "navigable", "mechanism": "panel", "argDependent": true, "longOutput": true, "note": "Task remoti MCP con ripresa, risultati e annullamento"},
  {"name": "workflow", "category": "attivita", "output": "navigable", "mechanism": "panel", "argDependent": false, "longOutput": true, "note": "Workflow ordinari, avvio e passi aggiornati dal vivo"},
  {"name": "redo", "category": "sessione", "output": "navigable", "mechanism": "panel", "argDependent": false, "longOutput": false, "note": "Conferma e annulla l'ultimo ritorno indietro"},
  {"name": "rewind", "category": "sessione", "output": "navigable", "mechanism": "panel", "argDependent": true, "longOutput": true, "note": "Ripristino esplicito di codice e conversazione"},
  {"name": "plugins", "category": "sistema", "output": "navigable", "mechanism": "panel", "argDependent": true, "longOutput": true, "note": "Gestione plugin, marketplace, configurazione e valutazioni"},
  { name: "clear", category: "sessione", output: "none", mechanism: "action", argDependent: false, longOutput: false, note: "Pulisce il terminale e apre una nuova chat conservando la precedente" },
  { name: "skills", category: "sistema", output: "navigable", mechanism: "panel", argDependent: false, longOutput: true, note: "skill caricate, descrizioni, percorsi e comandi in un pannello temporaneo" },
  { name: "memory", category: "sistema", output: "navigable", mechanism: "panel", argDependent: true, longOutput: true, note: "indice MEMORY.md e file della memoria di progetto in un pannello temporaneo; open apre la cartella" },
  { name: "mcp", category: "sistema", output: "navigable", mechanism: "panel", argDependent: false, longOutput: true, note: "server e strumenti MCP registrati, inclusi quelli on demand" },
  { name: "fallback", category: "modello", output: "navigable", mechanism: "picker", argDependent: true, longOutput: false, note: "scelta del modello di riserva se senza arg; conferma se passato un modello o off" },
  { name: "advisor", category: "modello", output: "navigable", mechanism: "picker", argDependent: true, longOutput: false, note: "picker advisor se senza arg; conferma se passato un modello o off" },
  { name: "fast", category: "modello", output: "transient", mechanism: "notice", argDependent: true, longOutput: false, note: "imposta o mostra Fast; indicatore accanto al modello" },
  { name: "queue", category: "interfaccia", output: "navigable", mechanism: "live-viewer", argDependent: false, longOutput: true, note: "gestione immediata dei messaggi in attesa, modifica e momento di consegna" },
  { name: "review", category: "interfaccia", output: "navigable", mechanism: "live-viewer", argDependent: true, longOutput: true, note: "schermata dedicata con sezioni, ricerca e dettaglio per operazione; Ctrl+R anche durante il run" },
  { name: "move", category: "sessione", output: "navigable", mechanism: "picker", argDependent: true, longOutput: false, note: "chiede se spostare o copiare le modifiche, poi riapre la chat nel nuovo worktree" },
  { name: "split", category: "sessione", output: "none", mechanism: "action", argDependent: true, longOutput: false, note: "mostra, scambia o chiude una seconda chat accanto a quella aperta" },
  { name: "chat", category: "sessione", output: "navigable", mechanism: "live-viewer", argDependent: true, longOutput: false, note: "vista Chat della colonna laterale; new apre una chat parallela, 1-9 cambia chat" },
  { name: "agents", category: "interfaccia", output: "navigable", mechanism: "live-viewer", argDependent: false, longOutput: true, note: "selettore delle sessioni degli agenti; stessa vista accessibile con Alt+A" },
  { name: "code-review", category: "sistema", output: "none", mechanism: "action", argDependent: true, longOutput: false, note: "invia all'agente la review delle modifiche con le regole dei REVIEW.md" },
  { name: "changelog", category: "sistema", output: "static", mechanism: "inline-text", argDependent: true, longOutput: false, note: "note di rilascio dall'ultima versione vista; con testo cerca" },
  { name: "dive", category: "modello", output: "navigable", mechanism: "panel", argDependent: true, longOutput: false, note: "pannello Gobid Dive; con on, off o stop agisce subito" },
  { name: "doctor", category: "sistema", output: "navigable", mechanism: "panel", argDependent: false, longOutput: true, note: "controllo di provider, MCP, hook, skill e istruzioni" },
  { name: "btw", category: "interfaccia", output: "navigable", mechanism: "panel", argDependent: true, longOutput: true, note: "risposta a una domanda a lato, fuori dalla conversazione" },
  { name: "notification", category: "interfaccia", output: "transient", mechanism: "notice", argDependent: true, longOutput: false, note: "mostra o imposta le notifiche desktop" },
  { name: "reload-plugins", category: "sistema", output: "transient", mechanism: "notice", argDependent: false, longOutput: false, note: "ricarica plugin e mod, conferma con un avviso" },
  { name: "help", category: "sistema", output: "navigable", mechanism: "picker", argDependent: false, longOutput: false, note: "palette comandi temporanea, Esc chiude senza lasciare testo" },
  { name: "copy", category: "interfaccia", output: "transient", mechanism: "notice", argDependent: true, longOutput: false, note: "copia testo negli appunti locali; conferma solo se il helper riesce" },
  { name: "active", category: "attivita", output: "navigable", mechanism: "panel", argDependent: false, longOutput: true, note: "elenco in sola lettura di processi, collaboratori, workflow, monitor, richieste programmate e obiettivo" },
  { name: "export", category: "sessione", output: "transient", mechanism: "notice", argDependent: true, longOutput: false, note: "salva la chat in Markdown, JSON o HTML con i segreti mascherati, senza sovrascrivere file" },
  { name: "editor", category: "interfaccia", output: "transient", mechanism: "notice", argDependent: true, longOutput: false, note: "apre l'editor esterno e riporta il testo nel campo senza inviarlo" },
  { name: "history", category: "interfaccia", output: "navigable", mechanism: "picker", argDependent: true, longOutput: false, note: "elenco dei messaggi già scritti; Invio riempie il campo senza inviare" },
  { name: "drafts", category: "interfaccia", output: "navigable", mechanism: "picker", argDependent: false, longOutput: false, note: "elenco delle bozze salvate sul computer; Invio riempie il campo senza inviare" },
  { name: "suspend", category: "sistema", output: "transient", mechanism: "notice", argDependent: false, longOutput: false, note: "restituisce il terminale alla shell; al ritorno la schermata è quella di prima" },
  { name: "find", category: "interfaccia", output: "transient", mechanism: "notice", argDependent: true, longOutput: false, note: "elenco dei risultati a schermo; Invio sposta la chat senza scrivere nulla" },
  { name: "keys", category: "interfaccia", output: "navigable", mechanism: "picker", argDependent: true, longOutput: true, note: "elenco delle scorciatoie con conflitti segnalati; con azione e tasti cambia subito" },
  { name: "vim", category: "interfaccia", output: "transient", mechanism: "notice", argDependent: false, longOutput: false, note: "accende o spegne i tasti Vim; solo conferma breve" },
  { name: "ship", category: "sessione", output: "none", mechanism: "action", argDependent: true, longOutput: false, note: "chiede a Talos di pubblicare il lavoro e segue la pull request" },
  { name: "security-review", category: "sistema", output: "none", mechanism: "action", argDependent: true, longOutput: false, note: "come code-review, ma cerca solo vulnerabilita'" },
  { name: "pr", category: "sessione", output: "transient", mechanism: "notice", argDependent: false, longOutput: false, note: "pannello a schermo; le azioni diventano una richiesta a Talos" },
  { name: "rename", category: "sessione", output: "navigable", mechanism: "panel", argDependent: true, longOutput: false, note: "Rinomina e rigenera il titolo mantenendo le scelte e l’input nel pannello" },
  { name: "commands", category: "sistema", output: "navigable", mechanism: "picker", argDependent: false, longOutput: true, note: "palette di TUTTI i comandi (builtin, estensioni, template, skill); Enter esegue la voce scelta" },
  { name: "model", category: "modello", output: "navigable", mechanism: "picker", argDependent: true, longOutput: false, note: "picker modelli se senza arg; testo di conferma se passato un nome" },
  { name: "login", category: "modello", output: "navigable", mechanism: "picker", argDependent: false, longOutput: false, note: "stato abbonamenti, poche righe statiche" },
  { name: "usage", category: "modello", output: "transient", mechanism: "notice", argDependent: false, longOutput: false, note: "usage provider esatto separato dalla stima locale del contesto" },
  { name: "effort", category: "modello", output: "navigable", mechanism: "picker", argDependent: true, longOutput: false, note: "picker livelli se senza arg; indicatore aggiornato se passato" },
  { name: "vibe", category: "vibe", output: "navigable", mechanism: "picker", argDependent: true, longOutput: false, note: "picker dei profili vibecoding; argomento imposta direttamente" },
  { name: "diff", category: "interfaccia", output: "navigable", mechanism: "panel", argDependent: true, longOutput: true, note: "modifiche git del progetto e delle cartelle aggiunte in sola lettura, una scheda per repository; con base o un ramo confronta da dove si e' staccato il ramo" },
  { name: "context", category: "vibe", output: "navigable", mechanism: "fold", argDependent: true, longOutput: true, note: "ricevuta Context Fabric collassabile, epoch, lease e gestione pin" },
  { name: "arch", category: "vibe", output: "navigable", mechanism: "fold", argDependent: true, longOutput: true, note: "mappa architetturale collassabile: moduli, dipendenze, cicli, entry point, hotspot" },
  { name: "theme", category: "interfaccia", output: "navigable", mechanism: "picker", argDependent: true, longOutput: false, note: "picker temi se senza arg; indicatore aggiornato se passato" },
  { name: "window", category: "gobidgroup", output: "transient", mechanism: "notice", argDependent: true, longOutput: false, note: "mostra o imposta la finestra di contesto; salvata nella configurazione globale" },
  { name: "dictate", category: "interfaccia", output: "transient", mechanism: "notice", argDependent: false, longOutput: false, note: "avvia o chiude la dettatura; il testo va nella bozza e non parte da solo" },
  { name: "screen-reader", category: "interfaccia", output: "transient", mechanism: "notice", argDependent: true, longOutput: false, note: "accende o spegne la modalita' lineare per lettori di schermo dal prossimo avvio" },
  { name: "reduced-motion", category: "interfaccia", output: "transient", mechanism: "notice", argDependent: true, longOutput: false, note: "ferma i fotogrammi delle animazioni senza fermare tempi e stato; segue il sistema se non scelto" },
  { name: "verbosity", category: "sistema", output: "transient", mechanism: "notice", argDependent: true, longOutput: false, note: "imposta o fa ruotare il livello di dettaglio della chat (low/medium/high); salvato nella configurazione globale" },
  { name: "autocompact", category: "gobidgroup", output: "transient", mechanism: "notice", argDependent: true, longOutput: false, note: "mostra o imposta la soglia in token di autocompact e checkpoint; salvata nella configurazione globale" },
  { name: "compact", category: "gobidgroup", output: "transient", mechanism: "notice", argDependent: false, longOutput: false, note: "stream di progresso compattazione, poche righe" },
  { name: "todo", category: "attivita", output: "navigable", mechanism: "multi-level-picker", argDependent: false, longOutput: true, note: "lista dei gruppi e delle attività con stato; fallback testo se non TTY" },
  { name: "collab", category: "attivita", output: "navigable", mechanism: "live-viewer", argDependent: true, longOutput: true, note: "viewer live dei collaboratori paralleli + report finale" },
  { name: "shell", category: "sistema", output: "navigable", mechanism: "panel", argDependent: true, longOutput: true, note: "lista o output di un task; l'output del task puo' essere lungo" },
  { name: "expand", category: "interfaccia", output: "navigable", mechanism: "fold", argDependent: true, longOutput: false, note: "espande fold collassati gia' esistenti" },
  { name: "img", category: "interfaccia", output: "transient", mechanism: "notice", argDependent: true, longOutput: false, note: "allega img #N: anteprima in pannello temporaneo da path; senza arg legge la clipboard di sistema" },
  { name: "config", category: "sistema", output: "navigable", mechanism: "panel", argDependent: false, longOutput: true, note: "blocco di configurazione in pannello temporaneo, puo' essere lungo" },
  { name: "cwd", category: "sistema", output: "transient", mechanism: "notice", argDependent: true, longOutput: false, note: "mostra il progetto; per cambiarlo propone un riavvio sicuro con talos -C" },
  { name: "reload", category: "sistema", output: "transient", mechanism: "notice", argDependent: false, longOutput: false, note: "ricarica le estensioni a caldo; poche righe di diff dei tool" },
  { name: "extensions", category: "sistema", output: "navigable", mechanism: "panel", argDependent: true, longOutput: true, note: "lista/gestione estensioni in pannello temporaneo; l'elenco cresce col numero di estensioni" },
  { name: "tree", category: "sessione", output: "navigable", mechanism: "panel", argDependent: true, longOutput: true, note: "albero della chat con filtri, rami richiudibili ed etichette; senza schermo elenco statico; con id e' azione di checkout" },
  { name: "sessions", category: "sessione", output: "navigable", mechanism: "panel", argDependent: false, longOutput: true, note: "elenco sessioni in pannello temporaneo, cresce col numero di sessioni" },
  { name: "resume", category: "sessione", output: "navigable", mechanism: "picker", argDependent: true, longOutput: false, note: "picker sessioni se senza arg; azione diretta se passato id" },
  { name: "fork", category: "sessione", output: "transient", mechanism: "notice", argDependent: true, longOutput: false, note: "copia la sessione corrente (o quella indicata) sotto un nuovo id e la riapre; l'originale resta intatto" },
  { name: "new", category: "sessione", output: "none", mechanism: "action", argDependent: false, longOutput: false, note: "crea una sessione nuova e vuota (alias /clear); azzera il contesto" },
  ...["init", "learn"].map(name => ({ name, category: "attivita" as const, output: "none" as const, mechanism: "action" as const, argDependent: true, longOutput: false, note: "chiede all'agente di proporre AGENTS.md, scritto solo dopo conferma" })),
  { name: "instructions", category: "sistema", output: "navigable", mechanism: "panel", argDependent: false, longOutput: true, note: "istruzioni e skill da indirizzi https, con testo e impronta da approvare" },
  { name: "style", category: "modello", output: "navigable", mechanism: "picker", argDependent: true, longOutput: false, note: "scelta dello stile delle risposte se senza arg; conferma se passato uno stile" },
  { name: "reply-language", category: "modello", output: "navigable", mechanism: "picker", argDependent: true, longOutput: false, note: "scelta della lingua delle risposte se senza arg; conferma se passata una lingua" },
  { name: "language", category: "interfaccia", output: "navigable", mechanism: "picker", argDependent: true, longOutput: false, note: "sceglie la lingua o segue il sistema; preferenza persistita" },
  { name: "remote", category: "sistema", output: "static", mechanism: "inline-text", argDependent: true, longOutput: false, note: "avvia il controllo remoto del provider (claude remote-control) e ne scrive l'output in chat" },
  { name: "quit", category: "sistema", output: "none", mechanism: "action", argDependent: false, longOutput: false, note: "esce, nessun output" },
];

const BY_NAME: ReadonlyMap<string, CommandOutputEntry> = new Map(ENTRIES.map((e) => [e.name, e]));

export function outputEntries(): readonly CommandOutputEntry[] {
  return ENTRIES;
}

export function outputEntry(name: string): CommandOutputEntry | undefined {
  const direct = BY_NAME.get(name);
  if (direct) return direct;
  const canonical = aliasToCanonical(name);
  return canonical ? BY_NAME.get(canonical) : undefined;
}

function aliasToCanonical(name: string): string | undefined {
  const cmd: BuiltinCommand | undefined = BUILTIN_COMMANDS.find(
    (c) => c.name === name || (c.aliases ?? []).includes(name),
  );
  return cmd?.name;
}

export function isNavigable(name: string): boolean {
  return outputEntry(name)?.output === "navigable";
}

export function navigableCommands(): readonly CommandOutputEntry[] {
  return ENTRIES.filter((e) => e.output === "navigable");
}

export function nonNavigableCommands(): readonly CommandOutputEntry[] {
  return ENTRIES.filter((e) => e.output !== "navigable");
}

export function migrationCandidates(): readonly CommandOutputEntry[] {
  return ENTRIES.filter((e) => e.output === "static" && e.longOutput);
}

export function needsMigration(name: string): boolean {
  const e = outputEntry(name);
  return e !== undefined && e.output === "static" && e.longOutput;
}

export interface OutputRegistrySummary {
  readonly total: number;
  readonly navigable: number;
  readonly static: number;
  readonly transient: number;
  readonly none: number;
  readonly toMigrate: number;
}

export function outputRegistrySummary(): OutputRegistrySummary {
  return {
    total: ENTRIES.length,
    navigable: ENTRIES.filter((e) => e.output === "navigable").length,
    transient: ENTRIES.filter((e) => e.output === "transient").length,
    static: ENTRIES.filter((e) => e.output === "static").length,
    none: ENTRIES.filter((e) => e.output === "none").length,
    toMigrate: migrationCandidates().length,
  };
}
