import { tr } from "./i18n.js";
import { liveDescriptions } from "./key-bindings.js";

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

export const BUILTIN_COMMANDS: readonly BuiltinCommand[] = liveDescriptions<BuiltinCommand>([
  { name: "voult", aliases:["vault"], hint:"", get desc() { return tr("Password e chiavi del progetto, mai mostrate in chat", "Project passwords and keys, never shown in the chat"); }, category:"sistema" },
  { name: "workspace", hint: "", get desc() { return tr("Progetto e directory aggiuntive", "Project and additional directories"); }, category: "sistema" },
  { name: "add-dir", hint: "[path] [--save]", get desc() { return tr("Aggiungi una directory al workspace", "Add a directory to the workspace"); }, category: "sistema" },
  { name: "remove-dir", hint: "[path]", get desc() { return tr("Rimuovi una directory dal workspace", "Remove a directory from the workspace"); }, category: "sistema" },
  { name: "cd", hint: "[path]", get desc() { return tr("Apri un altro progetto in una nuova sessione", "Open another project in a new session"); }, category: "sistema" },
  { name: "move", aliases: ["sposta"], get hint() { return tr("[nome]", "[name]"); }, get desc() { return tr("Porta la chat e le modifiche non salvate in una nuova copia di lavoro (worktree)", "Take the chat and uncommitted changes to a new working copy (worktree)"); }, category: "sessione" },
  { name: "split", aliases: ["affianca"], hint: "[1-9|swap|close]", get desc() { return tr("Due chat affiancate: apri o chiudi (Alt+L), scambia (Alt+X)", "Two chats side by side: open or close (Alt+L), swap (Alt+X)"); }, category: "sessione" },
  { name: "setup", hint: "", get desc() { return tr("Configura provider, modello e aspetto", "Set up provider, model and appearance"); }, category: "sistema", aliases: ["onboarding"] },
  { name: "feedback", get hint() { return tr("[descrizione]", "[description]"); }, get desc() { return tr("Apri il modulo per segnalare un problema con Talos", "Open the form to report a problem with Talos"); }, category: "sistema" },
  { name: "import", hint: "[codex|antigravity|cursor|claude|talos] [file]", get desc() { return tr("Importa una chat da un altro assistente o da un file di /export", "Import a chat from another assistant or from an /export file"); }, category: "sessione" },
  { name: "skills", hint: "", get desc() { return tr("Elenca, usa e importa le skill da altri assistenti", "List, use and import skills from other assistants"); }, category: "sistema" },
  { name: "memory", hint: "[open]", get desc() { return tr("Mostra la memoria del progetto; open apre la cartella", "Show project memory; open opens the folder"); }, category: "sistema", aliases: ["memoria"] },
  { name: "mcp", hint: "[server|reconnect all]", get desc() { return tr("Sfoglia server MCP, strumenti e parametri", "Browse MCP servers, tools and parameters"); }, category: "sistema" },
  { name: "hook", aliases: ["hooks"], get hint() { return tr("[create|nome]", "[create|name]"); }, get desc() { return tr("Fai partire comandi da soli quando succede qualcosa", "Run commands automatically when something happens"); }, category: "sistema" },
  { name: "enterprise", aliases: ["azienda"], hint: "[rules|flows|integrations]", get desc() { return tr("Regole aziendali, flussi e applicazioni collegate", "Company rules, flows and connected applications"); }, category: "sistema" },
  { name: "integrations", aliases: ["integrazioni"], get hint() { return tr("[nome]", "[name]"); }, get desc() { return tr("Flussi e applicazioni che usano Talos: passi, esecuzioni ed esiti", "Flows and applications that use Talos: steps, runs and results"); }, category: "sistema" },
  { name: "help", get hint() { return tr("[testo]", "[text]"); }, get desc() { return tr("Sfoglia e cerca i comandi con frecce, mouse o testo", "Browse and search commands with arrow keys, the mouse or text"); }, category: "sistema" },
  { name: "code-review", get hint() { return tr("[confronto|PR] [--deep] [--security] [--all] [--stack] [--comment] [--fix] [--include-nits] [--include-pre-existing]", "[comparison|PR] [--deep] [--security] [--all] [--stack] [--comment] [--fix] [--include-nits] [--include-pre-existing]"); }, get desc() { return tr("Fa controllare a Talos le modifiche, con le regole di revisione del progetto", "Have Talos check the changes, following the project's review rules"); }, category: "sistema" },
  { name: "changelog", aliases: ["release-notes"], get hint() { return tr("[testo]", "[text]"); }, get desc() { return tr("Novità di Talos dall'ultimo aggiornamento; con un testo cerca nelle note", "What's new in Talos since your last update; add text to search the notes"); }, category: "sistema" },
  { name: "doctor", aliases: ["checkup"], hint: "", get desc() { return tr("Controlla provider, MCP, hook, skill e file di istruzioni", "Check provider, MCP, hooks, skills and instruction files"); }, category: "sistema" },
  { name: "btw", get hint() { return tr("<domanda>", "<question>"); }, get desc() { return tr("Domanda veloce a lato: senza strumenti, non entra nella conversazione", "Quick side question: no tools, not added to the conversation"); }, category: "interfaccia" },
  { name: "copy", get hint() { return tr("[code [n] | testo]", "[code [n] | text]"); }, get desc() { return tr("Copia l’ultima risposta, il suo codice (/copy code) o il testo indicato", "Copy the last response, its code (/copy code) or the specified text"); }, category: "interfaccia" },
  { name: "export", get hint() { return tr("[md|json|html] [file]", "[md|json|html] [file]"); }, get desc() { return tr("Salva questa chat in un file Markdown, JSON o HTML", "Save this chat to a Markdown, JSON or HTML file"); }, category: "sessione", aliases: ["esporta"] },
  { name: "editor", get hint() { return tr("[testo]", "[text]"); }, get desc() { return tr("Scrivi il messaggio nel tuo editor (VISUAL o EDITOR) · Ctrl+X Ctrl+E", "Write the message in your editor (VISUAL or EDITOR) · Ctrl+X Ctrl+E"); }, category: "interfaccia" },
  { name: "history", aliases: ["cronologia"], get hint() { return tr("[testo]", "[text]"); }, get desc() { return tr("Riprendi un messaggio già scritto in questo progetto · Alt+R", "Reuse a message you wrote in this project · Alt+R"); }, category: "interfaccia" },
  { name: "drafts", aliases: ["bozze"], hint: "", get desc() { return tr("Riprendi o elimina una bozza messa da parte · Ctrl+S", "Get back or delete a draft you put aside · Ctrl+S"); }, category: "interfaccia" },
  { name: "suspend", aliases: ["sospendi"], hint: "", get desc() { return tr("Sospendi Talos e torna alla shell: fg lo riprende", "Suspend Talos and go back to the shell: fg resumes it"); }, category: "sistema" },
  { name: "find", aliases: ["cerca"], get hint() { return tr("[testo]", "[text]"); }, get desc() { return tr("Cerca nella chat e vai a quel punto · Ctrl+F", "Search the chat and go to that point · Ctrl+F"); }, category: "interfaccia" },
  { name: "vim", hint: "", get desc() { return tr("Accendi o spegni i tasti Vim nel campo di scrittura", "Turn Vim keys in the message field on or off"); }, category: "interfaccia" },
  { name: "ship", get hint() { return tr("[indicazioni | stop]", "[instructions | stop]"); }, get desc() { return tr("Rivedi il lavoro, aprilo come pull request e seguilo fino all'unione", "Review the work, open it as a pull request and follow it until merged"); }, category: "sessione" },
  { name: "security-review", get hint() { return tr("[confronto|PR|--all] [--deep] [--fix]", "[comparison|PR|--all] [--deep] [--fix]"); }, get desc() { return tr("Cerca vulnerabilità nelle modifiche o, con --all, in tutto il progetto", "Look for vulnerabilities in the changes or, with --all, in the whole project"); }, category: "sistema" },
  { name: "pr", aliases: ["mr"], hint: "", get desc() { return tr("Pull request o merge request del ramo: controlli, revisione e correzioni", "The branch's pull request or merge request: checks, review and fixes"); }, category: "sessione" },
  { name: "queue", hint: "", get desc() { return tr("Gestisci la coda · Alt+Q; da 3 richieste, Alt+T invia al team", "Manage queued messages; Alt+Q; Alt+T sends 3 or more requests to a team"); }, category: "interfaccia", aliases: ["coda"] },
  { name: "sandbox", hint: "", get desc() { return tr("Proteggi il computer: isola i comandi, la rete e le password", "Protect the computer: isolate commands, network and passwords"); }, category: "sistema" },
  { name: "permissions", hint: "", get desc() { return tr("Decidi cosa Talos può fare da solo e cosa deve chiederti", "Decide what Talos can do alone and what it must ask"); }, category: "sistema" },
  { name: "active", hint: "", get desc() { return tr("Tutto ciò che è in corso in una sola schermata: comandi, collaboratori, workflow, richieste programmate e obiettivo", "Everything in progress on one screen: commands, helpers, workflows, scheduled requests and goal"); }, category: "attivita", aliases: ["attivi"] },
  { name: "goal", get hint() { return tr("[condizione|pause|resume|clear]", "[condition|pause|resume|clear]"); }, get desc() { return tr("Dai un obiettivo: Talos continua finché non lo raggiunge", "Set a goal: Talos keeps going until it is reached"); }, category: "attivita" },
  { name: "loop", hint: "[5m prompt]", get desc() { return tr("Programma richieste che si ripetono o promemoria", "Schedule repeating requests or reminders"); }, category: "attivita" },
  { name: "monitor", hint: "", get desc() { return tr("Vedi e ferma ciò che Talos sta tenendo d'occhio", "See and stop what Talos is watching"); }, category: "attivita" },
  { name: "mcp-tasks", hint: "", desc: "Task MCP remoti, risultati e cancellazione", category: "sessione" },
  { name: "workflow", aliases: ["workflows"], hint: "", get desc() { return tr("Pannello dei workflow del progetto: avvia procedure ripetibili e controlla l'esito di ogni passo", "Project workflow panel: start repeatable procedures and check each step's result"); }, category: "attivita" },
  { name: "redo", hint: "", get desc() { return tr("Annulla l'ultimo /rewind: file e chat tornano al punto lasciato", "Undo the last /rewind: files and chat return to where you left"); }, category: "sessione" },
  { name: "rewind", hint: "", get desc() { return tr("Torna indietro: file e chat com'erano prima di una richiesta", "Go back: files and chat as they were before a request"); }, category: "sessione" },
  { name: "rename", get hint() { return tr("[titolo]", "[title]"); }, get desc() { return tr("Rinomina la chat: scegli se rigenerare dall'ultimo prompt o scrivere il titolo", "Rename the chat: regenerate from the latest prompt or enter a title"); }, category: "sessione" },
  { name: "commands", hint: "", get desc() { return tr("Cerca e apri tutti i comandi", "Search and open all commands"); }, category: "sistema", aliases: ["cmd"] },
  { name: "model", aliases: ["models"], get hint() { return tr("[servizio/modello|title|hide|show]", "[provider/model|title|hide|show]"); }, get desc() { return tr("Scegli o imposta il modello", "Choose or set the model"); }, category: "modello" },
  { name: "dive", hint: "[on|off|stop]", get desc() { return tr("Pannello gobid-dive: guida il computer a voce", "gobid-dive panel: guide the computer by voice"); }, category: "modello" },
  { name: "login", hint: "", get desc() { return tr("Gestisci accessi e abbonamenti", "Manage sign-ins and subscriptions"); }, category: "modello" },
  { name: "usage", hint: "", get desc() { return tr("Token della sessione, quote dell'abbonamento e reset", "Session tokens, subscription limits and resets"); }, category: "modello", aliases: ["tokens"] },
  { name: "effort", hint: "[default|none|minimal|low|medium|high|xhigh|max]", get desc() { return tr("Scegli quanto deve ragionare il modello", "Choose how much the model should think"); }, category: "modello" },
  { name: "advisor", hint: "[opus|sonnet|fable|haiku|off]", get desc() { return tr("Un secondo modello che dà consigli nei momenti importanti", "A second model that gives advice at important moments"); }, category: "modello" },
  { name: "fallback", get hint() { return tr("[servizio/modello|off]", "[provider/model|off]"); }, get desc() { return tr("Un modello di riserva se quello scelto è sovraccarico o la quota finisce", "A fallback model when the chosen one is overloaded or out of quota"); }, category: "modello" },
  { name: "fast", hint: "[on|off|status]", get desc() { return tr("Gestisci la modalità veloce e il relativo indicatore", "Manage fast mode and its indicator"); }, category: "modello" },
  { name: "vibe", get hint() { return tr("[auto|profilo]", "[auto|profile]"); }, get desc() { return tr("Scegli il profilo di lavoro", "Choose a work profile"); }, category: "vibe", aliases: ["profile"] },
  { name: "diff", get hint() { return tr("[base|ramo]", "[base|branch]"); }, get desc() { return tr("Vedi le modifiche non salvate in git; con base, tutte quelle dal ramo principale", "See uncommitted changes; with base, everything since the main branch"); }, category: "interfaccia" },
  { name: "context", hint: "[settings|details|export|pin|unpin|reset|close]", get desc() { return tr("Gestisci contesto e informazioni da conservare", "Manage context and pinned information"); }, category: "vibe", aliases: ["ctx"] },
  { name: "arch", hint: "[depth|close]", get desc() { return tr("Esplora moduli e dipendenze del progetto", "Explore project modules and dependencies"); }, category: "vibe", aliases: ["architettura"] },
  { name: "notification", aliases: ["notifications", "notifiche"], hint: "[on|off|status|test|sound on|off|style talos|system]", get desc() { return tr("Notifiche desktop quando Talos finisce, chiede un permesso o fa una domanda", "Desktop notifications when Talos finishes, needs a permission or asks a question"); }, category: "interfaccia" },
  { name: "theme", get hint() { return tr("[nome]", "[name]"); }, get desc() { return tr("Personalizza l'aspetto del terminale", "Customize terminal appearance"); }, category: "interfaccia", aliases: ["themes"] },
  { name: "language", hint: "[system|it|en|es|de]", get desc() { return tr("Scegli la lingua dell'interfaccia o segui il sistema", "Choose the interface language or follow the system"); }, category: "interfaccia", aliases: ["lang", "lingua", "idioma", "sprache"] },
  { name: "style", hint: "[default|concise|explanatory|learning|formal]", get desc() { return tr("Scegli come scrive il modello: conciso, didattico, formale…", "Choose how the model writes: concise, learning, formal…"); }, category: "modello", aliases: ["output-style", "stile"] },
  { name: "init", get hint() { return tr("[richiesta]", "[request]"); }, get desc() { return tr("Studia il progetto e propone le sue istruzioni in AGENTS.md", "Study the project and propose its instructions in AGENTS.md"); }, category: "attivita" },
  { name: "instructions", hint: "", get desc() { return tr("Istruzioni e skill da un indirizzo web, dopo la tua approvazione", "Instructions and skills from a web address, after you approve them"); }, category: "sistema" },
  { name: "learn", get hint() { return tr("[richiesta]", "[request]"); }, get desc() { return tr("Propone di aggiungere ad AGENTS.md ciò che è emerso in questa chat", "Propose adding what came up in this chat to AGENTS.md"); }, category: "attivita" },
  { name: "reply-language", get hint() { return tr("[lingua|auto]", "[language|auto]"); }, get desc() { return tr("Scegli in che lingua risponde il modello", "Choose which language the model replies in"); }, category: "modello" },
  { name: "review", get hint() { return tr("[attività|modifiche|team|problemi]", "[activity|changes|team|problems]"); }, get desc() { return tr("Esamina attività e modifiche", "Review tasks and changes"); }, category: "interfaccia", aliases: ["revisione"] },
  { name: "agents", hint: "", get desc() { return tr("Apri le chat dei collaboratori · Ctrl+R", "Open the agents' chats · Ctrl+R"); }, category: "interfaccia", aliases: ["agenti"] },
  { name: "window", hint: "[1m|500k|200000|auto]", get desc() { return tr("Scegli quanto testo il modello può tenere a mente (fino a 1M token)", "Choose how much text the model can keep in mind (up to 1M tokens)"); }, category: "gobidgroup", aliases: ["finestra"] },
  { name: "dictate", hint: "", aliases: ["dettatura"], get desc() { return tr("Detta il messaggio a voce: il testo entra nella bozza · Alt+D", "Dictate the message: the text goes into the draft · Alt+D"); }, category: "interfaccia" },
  { name: "keys", aliases: ["tasti", "keybindings"], get hint() { return tr("[azione tasti|reset]", "[action keys|reset]"); }, get desc() { return tr("Vedi e cambia le scorciatoie da tastiera", "See and change the keyboard shortcuts"); }, category: "interfaccia" },
  { name: "screen-reader", hint: "[on|off]", get desc() { return tr("Testo lineare e scelte numerate per i lettori di schermo", "Linear text and numbered choices for screen readers"); }, category: "interfaccia" },
  { name: "reduced-motion", hint: "[system|on|off]", get desc() { return tr("Ferma le animazioni dell'interfaccia o segui la scelta del sistema", "Stop interface animations or follow the system choice"); }, category: "interfaccia" },
  { name: "verbosity", hint: "[low|medium|high]", get desc() { return tr("Quanto dettaglio mostrare in chat: low riassume, medium una riga per operazione, high anche i risultati", "How much detail to show in the chat: low summarizes, medium one row per operation, high also the results"); }, category: "sistema" },
  { name: "autocompact", hint: "[300k|800000|auto|on|off]", get desc() { return tr("Scegli quando Talos riassume da solo le parti vecchie della chat", "Choose when Talos summarizes the older parts of the chat by itself"); }, category: "gobidgroup" },
  { name: "compact", get hint() { return tr("[istruzioni]", "[instructions]"); }, get desc() { return tr("Riassumi ora la chat per liberare spazio, senza perdere obiettivo e attività", "Summarize the chat now to free space, keeping goal and tasks"); }, category: "gobidgroup" },
  { name: "todo", hint: "", get desc() { return tr("Lista delle attività: da fare, in corso, completate e fallite · Ctrl+G", "Task list: pending, running, completed and failed; Ctrl+G"); }, category: "attivita", aliases: ["piano", "tasks", "attivita", "regno", "castello", "castelli"] },
  { name: "collab", get hint() { return tr("[obiettivo | attività1; attività2; ...]", "[goal | task1; task2; ...]"); }, get desc() { return tr("Assegna attività a collaboratori in parallelo", "Assign parallel tasks to collaborators"); }, category: "attivita", aliases: ["collaboratori", "kingdoms", "warm"] },
  { name: "shell", aliases: ["bg"], hint: "[id|kill <id>|timeout <id> <30m|2h|0>]", get desc() { return tr("Vedi i comandi in background, fermali o cambia il limite di tempo", "See background commands, stop them or change the time limit"); }, category: "sistema" },
  { name: "reload", hint: "", get desc() { return tr("Ricarica le estensioni del progetto senza riavviare", "Reload the project extensions without restarting"); }, category: "sistema", aliases: ["reload-ext"] },
  { name: "reload-plugins", hint: "", get desc() { return tr("Ricarica plugin e mod senza riavviare", "Reload plugins and mods without restarting"); }, category: "sistema" },
  { name: "plugins", aliases: ["plugin"], hint: "[create|install <path|repo>]", get desc() { return tr("Crea, importa e gestisci plugin Claude Code, Codex e Talos", "Create, import and manage Claude Code, Codex and Talos plugins"); }, category: "sistema" },
  { name: "extensions", get hint() { return tr("[on|off <id> | set <id> <chiave> <valore> | skill <id> [descrizione]]", "[on|off <id> | set <id> <key> <value> | skill <id> [description]]"); }, get desc() { return tr("Attiva, disattiva e regola le estensioni", "Turn extensions on or off and adjust them"); }, category: "sistema", aliases: ["ext"] },
  { name: "expand", hint: "[all]", get desc() { return tr("Apri i dettagli delle ultime operazioni", "Expand recent operation details"); }, category: "interfaccia" },
  { name: "img", hint: "<path>", get desc() { return tr("Allega un'immagine · Ctrl+V per incollare", "Attach an image; Ctrl+V to paste"); }, category: "interfaccia" },
  { name: "config", aliases: ["settings"], hint: "[details]", get desc() { return tr("Personalizza le impostazioni", "Customize settings"); }, category: "sistema" },
  { name: "cwd", hint: "[path]", get desc() { return tr("Mostra il progetto aperto e come passare a un altro", "Show the open project and how to switch to another"); }, category: "sistema", aliases: ["cd"] },
  { name: "tree", get hint() { return tr("[id [riassunto]|close]", "[id [summary]|close]"); }, get desc() { return tr("Vedi i punti della chat e torna a uno di essi", "See the points in the chat and go back to one"); }, category: "sessione" },
  { name: "sessions", hint: "[close]", get desc() { return tr("Elenca le chat salvate", "List the saved chats"); }, category: "sessione" },
  { name: "chat", hint: "[new|1-9|close [1-9]]", get desc() { return tr("Chat parallele nella stessa cartella: elenco, nuova (Alt+N), cambio (Alt+1..9), chiudi", "Parallel chats in the same folder: list, new (Alt+N), switch (Alt+1..9), close"); }, category: "sessione" },
  { name: "resume", hint: "[id]", get desc() { return tr("Cerca e riapri le chat salvate", "Find and reopen saved chats"); }, category: "sessione", aliases: ["chats"] },
  { name: "fork", hint: "[id]", get desc() { return tr("Duplica la chat (o quella indicata) e continua nella copia", "Fork this chat (or the given one) and continue in the copy"); }, category: "sessione" },
  { name: "clear", hint: "", get desc() { return tr("Pulisci il terminale e avvia una nuova chat", "Clear the terminal and start a new chat"); }, category: "sessione" },
  { name: "new", hint: "", get desc() { return tr("Apri una chat vuota; la precedente resta salvata", "Start an empty chat; the previous chat stays saved"); }, category: "sessione" },
  { name: "remote", hint: "[status|off]", get desc() { return tr("controllo remoto del provider (Claude Code: claude remote-control): /remote, /remote status, /remote off", "Provider remote control (Claude Code: claude remote-control): /remote, /remote status, /remote off"); }, category: "sistema", aliases: ["remoto"] },
  { name: "quit", hint: "", get desc() { return tr("esci", "Exit Talos"); }, category: "sistema", aliases: ["exit"] },
]);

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

const MOST_USED: readonly string[] = ["new", "resume", "rewind", "rename", "fork", "chat", "compact", "model", "login", "effort", "todo", "goal", "permissions", "review", "copy", "theme", "config", "help"];
const usage = (command: BuiltinCommand): number => { const at = MOST_USED.indexOf(command.name); return at < 0 ? MOST_USED.length : at; };

export function commandsByCategory(): ReadonlyArray<{ category: CommandCategory; label: string; commands: readonly BuiltinCommand[] }> {
  return CATEGORY_ORDER.map((category) => ({
    category,
    label: CATEGORY_LABELS[category],
    commands: BUILTIN_COMMANDS.filter((c) => c.category === category).sort((a, b) => usage(a) - usage(b)),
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
