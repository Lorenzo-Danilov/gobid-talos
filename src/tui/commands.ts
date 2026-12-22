import { tr } from "./i18n.js";

export type CommandCategory = "sessione" | "modello" | "vibe" | "gobidgroup" | "attivita" | "interfaccia" | "sistema";

export interface BuiltinCommand {
  readonly name: string;
  readonly hint: string;
  readonly desc: string;
  readonly category: CommandCategory;
  readonly aliases?: readonly string[];
}

export const CATEGORY_LABELS: Readonly<Record<CommandCategory, string>> = {
  get sessione() { return tr("sessione", "session"); },
  get modello() { return tr("modello e provider", "model and provider"); },
  get vibe() { return tr("vibecoding e contesto", "workflow and context"); },
  get gobidgroup() { return tr("metodo GobidGroup", "GobidGroup workflow"); },
  get attivita() { return tr("lista delle attività", "task list"); },
  get interfaccia() { return tr("interfaccia", "interface"); },
  get sistema() { return tr("sistema", "system"); },
};

export const CATEGORY_ORDER: readonly CommandCategory[] = [
  "sessione",
  "interfaccia",
  "modello",
  "vibe",
  "gobidgroup",
  "attivita",
  "sistema",
];

export const BUILTIN_COMMANDS: readonly BuiltinCommand[] = [
  { name: "voult", aliases:["vault"], hint:"", get desc() { return tr("Variabili segrete del progetto", "Project secret variables"); }, category:"sistema" },
  { name: "workspace", hint: "", get desc() { return tr("Progetto e directory aggiuntive", "Project and additional directories"); }, category: "sistema" },
  { name: "add-dir", hint: "[path]", get desc() { return tr("Aggiungi una directory al workspace", "Add a directory to the workspace"); }, category: "sistema" },
  { name: "remove-dir", hint: "[path]", get desc() { return tr("Rimuovi una directory dal workspace", "Remove a directory from the workspace"); }, category: "sistema" },
  { name: "cd", hint: "[path]", get desc() { return tr("Apri un altro progetto in una nuova sessione", "Open another project in a new session"); }, category: "sistema" },
  { name: "setup", hint: "", get desc() { return tr("Configura provider, modello e aspetto", "Set up provider, model and appearance"); }, category: "sistema", aliases: ["onboarding"] },
  { name: "feedback", hint: "[descrizione]", get desc() { return tr("Apri il modulo per segnalare un problema con Talos", "Open the form to report a problem with Talos"); }, category: "sistema" },
  { name: "import", hint: "[codex|antigravity|cursor|claude] [file]", get desc() { return tr("Importa una conversazione da un altro assistente", "Import a conversation from another assistant"); }, category: "sessione" },
  { name: "skills", hint: "", get desc() { return tr("Elenca, usa e importa le skill da altri assistenti", "List, use and import skills from other assistants"); }, category: "sistema" },
  { name: "memory", hint: "[open]", get desc() { return tr("Mostra la memoria del progetto; open apre la cartella", "Show project memory; open opens the folder"); }, category: "sistema", aliases: ["memoria"] },
  { name: "mcp", hint: "[server|reconnect all]", get desc() { return tr("Sfoglia server MCP, strumenti e parametri", "Browse MCP servers, tools and parameters"); }, category: "sistema" },
  { name: "hook", aliases: ["hooks"], hint: "[create|nome]", get desc() { return tr("Crea e gestisci hook, eventi e automazioni", "Create and manage hooks, events and automations"); }, category: "sistema" },
  { name: "help", hint: "[testo]", get desc() { return tr("Sfoglia e cerca i comandi con frecce, mouse o testo", "Browse and search commands with arrow keys, the mouse or text"); }, category: "sistema" },
  { name: "code-review", hint: "[confronto] [--include-nits] [--include-pre-existing]", get desc() { return tr("Review delle modifiche secondo i REVIEW.md del repository", "Review the changes following the repository's REVIEW.md files"); }, category: "sistema" },
  { name: "changelog", aliases: ["release-notes"], hint: "[testo]", get desc() { return tr("Novita' di Talos dall'ultimo aggiornamento; con un testo cerca nelle note", "What's new in Talos since your last update; add text to search the notes"); }, category: "sistema" },
  { name: "doctor", aliases: ["checkup"], hint: "", get desc() { return tr("Controlla provider, MCP, hook, skill e file di istruzioni", "Check provider, MCP, hooks, skills and instruction files"); }, category: "sistema" },
  { name: "btw", hint: "<domanda>", get desc() { return tr("Domanda veloce a lato: senza strumenti, non entra nella conversazione", "Quick side question: no tools, not added to the conversation"); }, category: "interfaccia" },
  { name: "copy", hint: "[code [n] | testo]", get desc() { return tr("Copia l’ultima risposta, il suo codice (/copy code) o il testo indicato", "Copy the last response, its code (/copy code) or the specified text"); }, category: "interfaccia" },
  { name: "queue", hint: "", get desc() { return tr("Gestisci la coda · Alt+Q; da 3 richieste, Alt+T invia al team", "Manage queued messages; Alt+Q; Alt+T sends 3 or more requests to a team"); }, category: "interfaccia", aliases: ["coda"] },
  { name: "sandbox", hint: "", get desc() { return tr("Configura isolamento OS, rete e protezione credenziali", "Configure OS isolation, network and credential protection"); }, category: "sistema" },
  { name: "permissions", hint: "", get desc() { return tr("Modalità dei permessi, bypass sicuro/rischio e regole allow, ask, deny", "Permission mode, bypass safe/risk and allow, ask, deny rules"); }, category: "sistema" },
  { name: "goal", hint: "[condizione|pause|resume|clear]", get desc() { return tr("Continua fino a una condizione finale verificata", "Continue until a verified completion condition"); }, category: "attivita" },
  { name: "loop", hint: "[5m prompt]", get desc() { return tr("Pianifica prompt ricorrenti o promemoria", "Schedule recurring prompts or reminders"); }, category: "attivita" },
  { name: "monitor", hint: "", get desc() { return tr("Monitora e arresta le sorgenti di eventi attive", "Inspect and stop active event monitors"); }, category: "attivita" },
  { name: "mcp-tasks", hint: "", desc: "Task MCP remoti, risultati e cancellazione", category: "sessione" },
  { name: "workflow", aliases: ["workflows"], hint: "", get desc() { return tr("Pannello dei workflow del progetto: avvia procedure ripetibili e controlla l'esito di ogni passo", "Project workflow panel: start repeatable procedures and check each step's result"); }, category: "attivita" },
  { name: "rewind", hint: "", get desc() { return tr("Ripristina file e conversazione da un checkpoint", "Restore files and conversation from a checkpoint"); }, category: "sessione" },
  { name: "rename", hint: "[titolo]", get desc() { return tr("Rinomina la chat: scegli se rigenerare dall'ultimo prompt o scrivere il titolo", "Rename the chat: regenerate from the latest prompt or enter a title"); }, category: "sessione" },
  { name: "commands", hint: "", get desc() { return tr("Cerca e apri tutti i comandi", "Search and open all commands"); }, category: "sistema", aliases: ["cmd"] },
  { name: "model", aliases: ["models"], hint: "[prov/modello]", get desc() { return tr("Scegli o imposta il modello", "Choose or set the model"); }, category: "modello" },
  { name: "dive", hint: "[on|off|stop]", get desc() { return tr("Pannello gobid-dive: guida il computer a voce", "gobid-dive panel: guide the computer by voice"); }, category: "modello" },
  { name: "login", hint: "", get desc() { return tr("Gestisci accessi e abbonamenti", "Manage sign-ins and subscriptions"); }, category: "modello" },
  { name: "usage", hint: "", get desc() { return tr("Token della sessione, quote dell'abbonamento e reset", "Session tokens, subscription limits and resets"); }, category: "modello", aliases: ["tokens"] },
  { name: "effort", hint: "[default|none|minimal|low|medium|high|xhigh|max]", get desc() { return tr("Scegli l'effort disponibile per il modello corrente", "Choose a supported effort for the current model"); }, category: "modello" },
  { name: "advisor", hint: "[opus|sonnet|fable|haiku|off]", get desc() { return tr("Modello advisor che Claude consulta ai momenti chiave", "Advisor model Claude consults at key moments"); }, category: "modello" },
  { name: "fast", hint: "[on|off|status]", get desc() { return tr("Gestisci la modalità veloce e il relativo indicatore", "Manage fast mode and its indicator"); }, category: "modello" },
  { name: "vibe", hint: "[auto|modalita]", get desc() { return tr("Scegli il profilo di lavoro", "Choose a work profile"); }, category: "vibe", aliases: ["profile"] },
  { name: "context", hint: "[settings|details|pin|unpin|reset|close]", get desc() { return tr("Gestisci contesto e informazioni da conservare", "Manage context and pinned information"); }, category: "vibe", aliases: ["ctx"] },
  { name: "arch", hint: "[depth|close]", get desc() { return tr("Esplora moduli e dipendenze del progetto", "Explore project modules and dependencies"); }, category: "vibe", aliases: ["architettura"] },
  { name: "notification", aliases: ["notifications", "notifiche"], hint: "[on|off|status|test|sound on|off|style talos|system]", get desc() { return tr("Notifiche desktop quando Talos finisce, chiede un permesso o fa una domanda", "Desktop notifications when Talos finishes, needs a permission or asks a question"); }, category: "interfaccia" },
  { name: "theme", hint: "[nome]", get desc() { return tr("Personalizza l'aspetto del terminale", "Customize terminal appearance"); }, category: "interfaccia", aliases: ["themes"] },
  { name: "language", hint: "[system|it|en|es|de]", get desc() { return tr("Scegli la lingua dell'interfaccia o segui il sistema", "Choose the interface language or follow the system"); }, category: "interfaccia", aliases: ["lang", "lingua", "idioma", "sprache"] },
  { name: "review", hint: "[attivita|modifiche|team|problemi]", get desc() { return tr("Esamina attività e modifiche", "Review tasks and changes"); }, category: "interfaccia", aliases: ["revisione"] },
  { name: "agents", hint: "", get desc() { return tr("Chat dei sub agent · Ctrl+R", "Subagent chats; Ctrl+R"); }, category: "interfaccia", aliases: ["agenti"] },
  { name: "window", hint: "[1m|500k|200000|auto]", get desc() { return tr("Imposta la finestra di contesto (fino a 1M token)", "Set the context window (up to 1M tokens)"); }, category: "gobidgroup", aliases: ["finestra"] },
  { name: "verbosity", hint: "[low|medium|high]", get desc() { return tr("Livello di dettaglio della chat: low riassume ogni serie di strumenti, medium una riga per strumento, high anche le anteprime", "Transcript detail level: low summarizes each run of tools, medium one row per tool, high also the previews"); }, category: "sistema" },
  { name: "autocompact", hint: "[300k|800000|auto|on|off]", get desc() { return tr("Imposta a quanti token compattare e fare i checkpoint", "Set the token count for auto-compact and checkpoints"); }, category: "gobidgroup" },
  { name: "compact", hint: "[istruzioni]", get desc() { return tr("Compatta la cronologia JSON conservando obiettivo, attivita aperte e lavoro recente", "Compact the JSON session history while preserving the goal, open tasks and recent work"); }, category: "gobidgroup" },
  { name: "todo", hint: "", get desc() { return tr("Lista delle attività: da fare, in corso, completate e fallite · Ctrl+G", "Task list: pending, running, completed and failed; Ctrl+G"); }, category: "attivita", aliases: ["piano", "tasks", "attivita", "regno", "castello", "castelli"] },
  { name: "collab", hint: "[obiettivo | attività1; attività2; ...]", get desc() { return tr("Assegna attività a collaboratori in parallelo", "Assign parallel tasks to collaborators"); }, category: "attivita", aliases: ["collaboratori", "kingdoms", "warm"] },
  { name: "shell", aliases: ["bg"], hint: "[id|kill <id>|timeout <id> <30m|2h|0>]", get desc() { return tr("Shell in background: output, arresto e limite di tempo (default 30 min)", "Background shells: output, stop and time limit (default 30 min)"); }, category: "sistema" },
  { name: "reload", hint: "", get desc() { return tr("ricarica le estensioni da .talos/extensions a caldo", "Reload extensions from .talos/extensions"); }, category: "sistema", aliases: ["reload-ext"] },
  { name: "reload-plugins", hint: "", get desc() { return tr("Ricarica plugin installati, mod e cartelle di --plugin-dir senza riavviare", "Reload installed plugins, mods and --plugin-dir folders without restarting"); }, category: "sistema" },
  { name: "plugins", aliases: ["plugin"], hint: "[create|install <path|repo>]", get desc() { return tr("Crea, importa e gestisci plugin Claude Code, Codex e Talos", "Create, import and manage Claude Code, Codex and Talos plugins"); }, category: "sistema" },
  { name: "extensions", hint: "[on|off <id> | set <id> <chiave> <valore>]", get desc() { return tr("lista e gestione estensioni (abilita/disabilita, impostazioni)", "List and manage extensions and settings"); }, category: "sistema", aliases: ["ext"] },
  { name: "expand", hint: "[all]", get desc() { return tr("Apri i dettagli delle ultime operazioni", "Expand recent operation details"); }, category: "interfaccia" },
  { name: "img", hint: "<path>", get desc() { return tr("Allega un'immagine · Ctrl+V per incollare", "Attach an image; Ctrl+V to paste"); }, category: "interfaccia" },
  { name: "config", aliases: ["settings"], hint: "[details]", get desc() { return tr("Personalizza le impostazioni", "Customize settings"); }, category: "sistema" },
  { name: "cwd", hint: "[path]", get desc() { return tr("mostra il progetto; un cambio sicuro richiede riavvio con talos -C", "Show the project; safely switch with talos -C after restarting"); }, category: "sistema", aliases: ["cd"] },
  { name: "tree", hint: "[id|close]", get desc() { return tr("albero sessione collassabile; con id sposta la testa; /tree close lo nasconde", "Browse the session tree; use an ID to move the head, or /tree close to hide it"); }, category: "sessione" },
  { name: "sessions", hint: "[close]", get desc() { return tr("elenco sessioni salvate (collassabile, /sessions close lo nasconde)", "List saved sessions; /sessions close hides the list"); }, category: "sessione" },
  { name: "chat", hint: "[new|1-9|close [1-9]]", get desc() { return tr("Chat parallele nella stessa cartella: elenco, nuova (Alt+N), cambio (Alt+1..9), chiudi", "Parallel chats in the same folder: list, new (Alt+N), switch (Alt+1..9), close"); }, category: "sessione" },
  { name: "resume", hint: "[id]", get desc() { return tr("Cerca e riapri le chat salvate", "Find and reopen saved chats"); }, category: "sessione", aliases: ["chats"] },
  { name: "fork", hint: "[id]", get desc() { return tr("Duplica la chat (o quella indicata) e continua nella copia", "Fork this chat (or the given one) and continue in the copy"); }, category: "sessione" },
  { name: "clear", hint: "", get desc() { return tr("Pulisci il terminale e avvia una nuova chat", "Clear the terminal and start a new chat"); }, category: "sessione" },
  { name: "new", hint: "", get desc() { return tr("Apri una chat vuota; la precedente resta salvata", "Start an empty chat; the previous chat stays saved"); }, category: "sessione" },
  { name: "remote", hint: "[status|off]", get desc() { return tr("controllo remoto del provider (Claude Code: claude remote-control): /remote, /remote status, /remote off", "Provider remote control (Claude Code: claude remote-control): /remote, /remote status, /remote off"); }, category: "sistema", aliases: ["remoto"] },
  { name: "quit", hint: "", get desc() { return tr("esci", "Exit Talos"); }, category: "sistema", aliases: ["exit"] },
];

export function builtinNames(): readonly string[] {
  return BUILTIN_COMMANDS.flatMap((c) => [c.name, ...(c.aliases ?? [])]);
}

export function visibleBuiltinNames(): readonly string[] {
  const legacy = new Set(["regno", "castello", "castelli", "kingdoms", "warm"]);
  return builtinNames().filter((name) => !legacy.has(name));
}

export function slashCommandSuggestions(names: readonly string[], buffer: string,
  describe: (name: string) => string = () => ""): { name: string; description: string }[] {
  const prefix = buffer.replace(/^\//, "").toLowerCase();
  const seen = new Set<string>();
  const suggestions: { name: string; description: string }[] = [];
  for (const name of names) {
    if (!name.toLowerCase().startsWith(prefix)) continue;
    const builtin = BUILTIN_COMMANDS.find(command => command.name === name || command.aliases?.includes(name));
    const canonical = builtin?.name ?? name;
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    suggestions.push({ name: canonical, description: builtin?.desc ?? describe(name) });
  }
  return suggestions;
}

export function commandsByCategory(): ReadonlyArray<{ category: CommandCategory; label: string; commands: readonly BuiltinCommand[] }> {
  return CATEGORY_ORDER.map((category) => ({
    category,
    label: CATEGORY_LABELS[category],
    commands: BUILTIN_COMMANDS.filter((c) => c.category === category),
  })).filter((g) => g.commands.length > 0);
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        (curr[j - 1] ?? 0) + 1,
        (prev[j] ?? 0) + 1,
        (prev[j - 1] ?? 0) + cost,
      );
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length] ?? 0;
}

export function suggestCommands(input: string, candidates: readonly string[], max = 3): readonly string[] {
  const needle = input.trim().toLowerCase();
  if (!needle) return [];
  const threshold = Math.min(4, Math.max(2, Math.ceil(needle.length / 2)));
  const scored = candidates
    .map((name) => {
      const lower = name.toLowerCase();
      if (lower.startsWith(needle) || needle.startsWith(lower)) return { name, dist: 0 };
      return { name, dist: levenshtein(needle, lower) };
    })
    .filter((s) => s.dist <= threshold)
    .sort((a, b) => a.dist - b.dist || a.name.length - b.name.length);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of scored) {
    if (seen.has(s.name)) continue;
    seen.add(s.name);
    out.push(s.name);
    if (out.length >= max) break;
  }
  return out;
}
