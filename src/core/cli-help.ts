export type HelpLanguage = "it" | "en" | "es" | "de";
type Words = readonly [it: string, en: string, es: string, de: string];
type Row = readonly [left: string | Words, words: Words];
export interface HelpSection { readonly title: Words; readonly rows: readonly Row[] }

export const HELP_COLUMN: Readonly<Record<HelpLanguage, 0 | 1 | 2 | 3>> = { it: 0, en: 1, es: 2, de: 3 };
const LEFT_WIDTH = 32;

const INTRO: Words = [
  "Talos - l'assistente GobidGroup per programmare dal terminale",
  "Talos - the GobidGroup coding assistant for the terminal",
  "Talos - el asistente de GobidGroup para programar desde el terminal",
  "Talos - der GobidGroup-Assistent zum Programmieren im Terminal",
];

const CLOSING: Words = [
  "Le estensioni possono aggiungere altre opzioni: scrivile come --nome=valore.",
  "Extensions can add more options: write them as --name=value.",
  "Las extensiones pueden añadir más opciones: escríbelas como --nombre=valor.",
  "Erweiterungen können weitere Optionen ergänzen: schreibe sie als --name=wert.",
];

export const HELP_SECTIONS: readonly HelpSection[] = [
  { title: ["USO", "USAGE", "USO", "VERWENDUNG"], rows: [
    ["talos", ["apre Talos nella cartella corrente", "opens Talos in the current folder", "abre Talos en la carpeta actual", "öffnet Talos im aktuellen Ordner"]],
    [["talos -p \"richiesta\"", "talos -p \"request\"", "talos -p \"petición\"", "talos -p \"Anfrage\""], ["risponde a una sola richiesta ed esce", "answers a single request and exits", "responde a una sola petición y termina", "beantwortet eine einzelne Anfrage und beendet sich"]],
    ["talos -c", ["riprende l'ultima chat", "resumes the latest chat", "reanuda el último chat", "setzt den letzten Chat fort"]],
    ["talos --doctor", ["controlla che tutto sia configurato bene", "checks that everything is set up correctly", "comprueba que todo esté bien configurado", "prüft, ob alles richtig eingerichtet ist"]],
    [["talos update [versione]", "talos update [version]", "talos update [versión]", "talos update [Version]"], ["installa l'ultima versione o quella indicata", "installs the latest version or the one you name", "instala la última versión o la indicada", "installiert die neueste oder die angegebene Version"]],
    ["talos auth login|logout|status", ["collega, scollega o elenca i fornitori, senza aprire Talos", "connects, disconnects or lists providers, without opening Talos", "conecta, desconecta o enumera proveedores, sin abrir Talos", "verbindet, trennt oder listet Anbieter, ohne Talos zu öffnen"]],
    [["talos models [testo] [--json]", "talos models [text] [--json]", "talos models [texto] [--json]", "talos models [Text] [--json]"], ["elenca i modelli che puoi usare, con finestra e prezzi", "lists the models you can use, with window and prices", "enumera los modelos disponibles, con ventana y precios", "listet die nutzbaren Modelle mit Fenster und Preisen"]],
    ["talos sessions list [--json]", ["elenca le ultime chat, anche per gli script", "lists the latest chats, also for scripts", "enumera los últimos chats, también para scripts", "listet die neuesten Chats auf, auch für Skripte"]],
    ["talos stats [--json]", ["consumi e costi per modello e per progetto", "usage and cost by model and by project", "consumo y coste por modelo y por proyecto", "Verbrauch und Kosten je Modell und Projekt"]],
    ["talos schema <config|...>", ["mostra lo schema dei file di impostazioni, per l'editor", "shows the schema of the settings files, for your editor", "muestra el esquema de los archivos de ajustes, para el editor", "zeigt das Schema der Einstellungsdateien, für den Editor"]],
    ["talos dashboard", ["apre nel browser il pannello per gestire Talos", "opens the panel to manage Talos in your browser", "abre en el navegador el panel para gestionar Talos", "öffnet das Panel zur Verwaltung von Talos im Browser"]],
    ["talos enterprise show|serve", ["mostra regole e integrazioni, o apre gli endpoint aziendali", "shows rules and integrations, or opens the company endpoints", "muestra reglas e integraciones, o abre los endpoints de empresa", "zeigt Regeln und Integrationen oder öffnet die Firmen-Endpunkte"]],
    ["talos storage clean [--dry-run]", ["libera spazio nelle chat salvate in ~/.talos", "frees space in the chats saved in ~/.talos", "libera espacio en los chats guardados en ~/.talos", "schafft Platz bei den Chats in ~/.talos"]],
    ["talos mcp", ["fa comandare i Talos aperti da Claude Desktop", "lets Claude Desktop control the open Talos windows", "permite controlar los Talos abiertos desde Claude Desktop", "lässt Claude Desktop die offenen Talos steuern"]],
    [["talos mcp add-json <nome>", "talos mcp add-json <name>", "talos mcp add-json <nombre>", "talos mcp add-json <Name>"], ["aggiunge un server MCP leggendo il JSON in ingresso", "adds an MCP server, reading its JSON from standard input", "añade un servidor MCP leyendo el JSON de la entrada", "fügt einen MCP-Server hinzu, JSON von der Standardeingabe"]],
    ["talos mcp list|login|logout", ["elenca i server MCP e gestisce i loro accessi dal browser", "lists the MCP servers and manages their browser sign-ins", "enumera los servidores MCP y gestiona sus accesos web", "listet MCP-Server und verwaltet ihre Browser-Anmeldungen"]],
    [["talos code-review eval <PR>", "talos code-review eval <PR>", "talos code-review eval <PR>", "talos code-review eval <PR>"], ["prova su vecchie pull request se REVIEW.md migliora le review", "tests on old pull requests whether REVIEW.md improves reviews", "prueba en PR antiguas si REVIEW.md mejora las revisiones", "testet an alten PRs, ob REVIEW.md die Reviews verbessert"]],
    ["talos plugin details|configure|init|tag|catalog", ["crea, configura e pubblica i plugin", "creates, configures and publishes plugins", "crea, configura y publica plugins", "erstellt und konfiguriert Plugins"]],
    ["talos plugin list|install|update|enable|disable|remove", ["gestisce i plugin installati", "manages the installed plugins", "gestiona los plugins instalados", "verwaltet installierte Plugins"]],
    [["talos plugin validate|test|eval <cartella>", "talos plugin validate|test|eval <folder>", "talos plugin validate|test|eval <carpeta>", "talos plugin validate|test|eval <Ordner>"], ["controlla, prova o valuta un plugin che scrivi tu", "checks, tests or evaluates a plugin you are writing", "comprueba, prueba o evalúa un plugin que escribes", "prüft, testet oder bewertet dein eigenes Plugin"]],
    [["talos plugin eval-report <file>", "talos plugin eval-report <file>", "talos plugin eval-report <archivo>", "talos plugin eval-report <Datei>"], ["mostra il risultato di una valutazione salvata", "shows the result of a saved evaluation", "muestra el resultado de una evaluación guardada", "zeigt das Ergebnis einer gespeicherten Bewertung"]],
    ["talos completion bash|zsh|fish|powershell", ["completa i comandi con Tab nella tua shell", "completes commands with Tab in your shell", "completa los comandos con Tab en tu shell", "vervollständigt Befehle mit Tab in deiner Shell"]],
  ] },
  { title: ["MODALITÀ", "MODES", "MODOS", "MODI"], rows: [
    ["-p, --print", ["risponde a una sola richiesta ed esce", "answers a single request and exits", "responde a una sola petición y termina", "beantwortet eine einzelne Anfrage und beendet sich"]],
    ["    --login", ["apre Talos per accedere a un account", "opens Talos to sign in to an account", "abre Talos para iniciar sesión en una cuenta", "öffnet Talos zur Anmeldung bei einem Konto"]],
    ["    --doctor", ["controlla accessi, modello e chat salvate", "checks sign-ins, model and saved chats", "comprueba accesos, modelo y chats guardados", "prüft Anmeldungen, Modell und gespeicherte Chats"]],
    ["    --acp", ["collega Talos a un editor (Zed, T3 Code, ...)", "connects Talos to an editor (Zed, T3 Code, ...)", "conecta Talos a un editor (Zed, T3 Code, ...)", "verbindet Talos mit einem Editor (Zed, T3 Code, ...)"]],
    ["    --rpc", ["fa usare Talos da un altro programma (JSONL)", "lets another program use Talos (JSONL)", "permite usar Talos desde otro programa (JSONL)", "lässt ein anderes Programm Talos nutzen (JSONL)"]],
    ["    --json", ["risultati in JSON, per gli script", "results as JSON, for scripts", "resultados en JSON, para scripts", "Ergebnisse als JSON, für Skripte"]],
    [["    --file <file>", "    --file <file>", "    --file <archivo>", "    --file <Datei>"], ["allega un file del progetto alla richiesta *", "attaches a project file to the request *", "adjunta un archivo del proyecto a la petición *", "hängt eine Projektdatei an die Anfrage an *"]],
    ["    --init", ["prepara il progetto prima di --print", "prepares the project before --print", "prepara el proyecto antes de --print", "bereitet das Projekt vor --print vor"]],
    ["    --init-only", ["prepara il progetto ed esce, senza modello", "prepares the project and exits, without a model", "prepara el proyecto y termina, sin modelo", "bereitet das Projekt vor und beendet sich, ohne Modell"]],
    ["    --maintenance", ["fa la manutenzione del progetto prima di --print", "runs project maintenance before --print", "hace el mantenimiento del proyecto antes de --print", "führt vor --print die Projektwartung aus"]],
  ] },
  { title: ["LAVORO AUTONOMO", "UNATTENDED WORK", "TRABAJO AUTÓNOMO", "SELBSTSTÄNDIGE ARBEIT"], rows: [
    ["    --work", ["svolge le attività in coda, una alla volta", "works through the queued tasks, one at a time", "realiza las tareas en cola, una a una", "arbeitet die Aufgaben der Warteschlange nacheinander ab"]],
    ["    --work-list", ["mostra le attività in coda ed esce", "shows the queued tasks and exits", "muestra las tareas en cola y termina", "zeigt die Aufgaben der Warteschlange und beendet sich"]],
    [["    --work-scope <nome>", "    --work-scope <name>", "    --work-scope <nombre>", "    --work-scope <Name>"], ["sceglie quale coda usare (di norma: default)", "chooses which queue to use (normally: default)", "elige qué cola usar (normalmente: default)", "wählt die Warteschlange (normalerweise: default)"]],
    [["    --work-verify <comando>", "    --work-verify <command>", "    --work-verify <comando>", "    --work-verify <Befehl>"], ["un'attività è finita solo se il comando riesce", "a task is done only if the command succeeds", "una tarea termina solo si el comando tiene éxito", "eine Aufgabe ist erst fertig, wenn der Befehl gelingt"]],
    ["    --work-max <N>", ["si ferma dopo N attività (di norma 25)", "stops after N tasks (normally 25)", "se detiene tras N tareas (normalmente 25)", "stoppt nach N Aufgaben (normalerweise 25)"]],
    ["    --work-minutes <N>", ["dopo N minuti non inizia altre attività", "starts no new tasks after N minutes", "tras N minutos no empieza más tareas", "beginnt nach N Minuten keine neuen Aufgaben"]],
  ] },
  { title: ["MODELLO E PROGETTO", "MODEL AND PROJECT", "MODELO Y PROYECTO", "MODELL UND PROJEKT"], rows: [
    [["-m, --model <servizio/modello>", "-m, --model <provider/model>", "-m, --model <servicio/modelo>", "-m, --model <Anbieter/Modell>"], ["sceglie il modello", "chooses the model", "elige el modelo", "wählt das Modell"]],
    [["    --agent <nome>", "    --agent <name>", "    --agent <nombre>", "    --agent <Name>"], ["agente principale: il tuo o quello di un progetto fidato", "main agent: one of yours or of a trusted project", "agente principal: tuyo o de un proyecto de confianza", "Hauptagent: deiner oder aus einem vertrauten Projekt"]],
    [["    --effort <livello>", "    --effort <level>", "    --effort <nivel>", "    --effort <Stufe>"], ["quanto ragiona il modello, solo stavolta (low, high, ...)", "how much the model reasons, this time only (low, high, ...)", "cuánto razona el modelo, solo esta vez (low, high, ...)", "wie viel das Modell nachdenkt, nur jetzt (low, high, ...)"]],
    [["    --fallback-model <modello>", "    --fallback-model <model>", "    --fallback-model <modelo>", "    --fallback-model <Modell>"], ["riserva se il primo è sovraccarico o senza quota (max 3: a,b,c)", "used when the first is overloaded or out of quota (max 3: a,b,c)", "reserva si el primero está saturado o sin cuota (máx. 3: a,b,c)", "Ersatz bei Überlastung oder ohne Kontingent (max. 3: a,b,c)"]],
    [["    --advisor <modello|off>", "    --advisor <model|off>", "    --advisor <modelo|off>", "    --advisor <Modell|off>"], ["secondo modello che dà consigli (opus, sonnet, ...)", "second model that gives advice (opus, sonnet, ...)", "segundo modelo que aconseja (opus, sonnet, ...)", "zweites Modell, das berät (opus, sonnet, ...)"]],
    [["-C, --cwd <cartella>", "-C, --cwd <folder>", "-C, --cwd <carpeta>", "-C, --cwd <Ordner>"], ["apre il progetto in quella cartella", "opens the project in that folder", "abre el proyecto de esa carpeta", "öffnet das Projekt in diesem Ordner"]],
    [["    --add-dir <cartella>", "    --add-dir <folder>", "    --add-dir <carpeta>", "    --add-dir <Ordner>"], ["aggiunge un'altra cartella al progetto *", "adds another folder to the project *", "añade otra carpeta al proyecto *", "fügt dem Projekt einen weiteren Ordner hinzu *"]],
    [["    --vibe <profilo>", "    --vibe <profile>", "    --vibe <perfil>", "    --vibe <Profil>"], ["profilo di lavoro: classic o custom-<nome> (vedi /vibe)", "work profile: classic or custom-<name> (see /vibe)", "perfil de trabajo: classic o custom-<nombre> (ver /vibe)", "Arbeitsprofil: classic oder custom-<Name> (siehe /vibe)"]],
    [["    --config <file>", "    --config <file>", "    --config <archivo>", "    --config <Datei>"], ["usa questo file di impostazioni", "uses this settings file", "usa este archivo de ajustes", "verwendet diese Einstellungsdatei"]],
    [["    --prompt-template <file>", "    --prompt-template <file>", "    --prompt-template <archivo>", "    --prompt-template <Datei>"], ["aggiunge richieste pronte da un file o cartella *", "adds ready-made requests from a file or folder *", "añade peticiones preparadas de un archivo o carpeta *", "fügt fertige Anfragen aus Datei oder Ordner hinzu *"]],
    [["    --system-prompt <testo>", "    --system-prompt <text>", "    --system-prompt <texto>", "    --system-prompt <Text>"], ["sostituisce le istruzioni di base di Talos", "replaces Talos's base instructions", "sustituye las instrucciones básicas de Talos", "ersetzt die Grundanweisungen von Talos"]],
    [["    --system-prompt-file <file>", "    --system-prompt-file <file>", "    --system-prompt-file <archivo>", "    --system-prompt-file <Datei>"], ["come sopra, leggendole da un file", "same as above, read from a file", "como arriba, leídas de un archivo", "wie oben, aus einer Datei gelesen"]],
    [["    --append-system-prompt <testo>", "    --append-system-prompt <text>", "    --append-system-prompt <texto>", "    --append-system-prompt <Text>"], ["aggiunge istruzioni a quelle di Talos", "adds instructions to Talos's own", "añade instrucciones a las de Talos", "ergänzt die Anweisungen von Talos"]],
    [["    --append-system-prompt-file <file>", "    --append-system-prompt-file <file>", "    --append-system-prompt-file <archivo>", "    --append-system-prompt-file <Datei>"], ["come sopra, leggendole da un file", "same as above, read from a file", "como arriba, leídas de un archivo", "wie oben, aus einer Datei gelesen"]],
    [["    --skill <cartella>", "    --skill <folder>", "    --skill <carpeta>", "    --skill <Ordner>"], ["aggiunge una skill *", "adds a skill *", "añade una skill *", "fügt einen Skill hinzu *"]],
    ["    --no-skills", ["parte senza skill", "starts without skills", "empieza sin skills", "startet ohne Skills"]],
  ] },
  { title: ["CHAT E SICUREZZA", "CHATS AND SAFETY", "CHATS Y SEGURIDAD", "CHATS UND SICHERHEIT"], rows: [
    ["-c, --continue", ["riprende l'ultima chat", "resumes the latest chat", "reanuda el último chat", "setzt den letzten Chat fort"]],
    ["    --resume [id]", ["riprende una chat; senza id le mostra tutte", "resumes a chat; without an id it lists them all", "reanuda un chat; sin id los muestra todos", "setzt einen Chat fort; ohne ID werden alle gezeigt"]],
    [["-w, --worktree [nome]", "-w, --worktree [name]", "-w, --worktree [nombre]", "-w, --worktree [Name]"], ["lavora in una copia isolata del progetto, su un ramo nuovo", "works in an isolated copy of the project, on a new branch", "trabaja en una copia aislada del proyecto, en una rama nueva", "arbeitet in einer isolierten Projektkopie auf neuem Branch"]],
    ["    --fork", ["con --continue o --resume: prosegue in una copia della chat", "with --continue or --resume: goes on in a copy of the chat", "con --continue o --resume: sigue en una copia del chat", "mit --continue oder --resume: macht in einer Chatkopie weiter"]],
    ["    --session-id <id>", ["usa la chat con questo id", "uses the chat with this id", "usa el chat con este id", "verwendet den Chat mit dieser ID"]],
    [["    --name <nome>", "    --name <name>", "    --name <nombre>", "    --name <Name>"], ["dà un nome alla chat", "gives the chat a name", "da un nombre al chat", "gibt dem Chat einen Namen"]],
    ["    --approve", ["si fida di estensioni e hook del progetto", "trusts the project's extensions and hooks", "confía en las extensiones y hooks del proyecto", "vertraut den Erweiterungen und Hooks des Projekts"]],
    ["    --no-approve", ["ignora estensioni e hook del progetto", "ignores the project's extensions and hooks", "ignora las extensiones y hooks del proyecto", "ignoriert die Erweiterungen und Hooks des Projekts"]],
    ["    --yolo", ["non chiede mai conferma: usare con cautela", "never asks for confirmation: use with care", "nunca pide confirmación: úsalo con cuidado", "fragt nie nach Bestätigung: mit Vorsicht verwenden"]],
    ["    --max-turns <n>", ["si ferma dopo n turni, agenti compresi", "stops after n turns, agents included", "se detiene tras n turnos, agentes incluidos", "stoppt nach n Runden, Agenten eingeschlossen"]],
    ["    --max-tokens <n>", ["si ferma dopo n token, agenti compresi", "stops after n tokens, agents included", "se detiene tras n tokens, agentes incluidos", "stoppt nach n Tokens, Agenten eingeschlossen"]],
    ["    --max-cost <usd>", ["si ferma alla spesa indicata, in dollari", "stops at the given spend, in dollars", "se detiene al gasto indicado, en dólares", "stoppt bei den angegebenen Kosten, in Dollar"]],
    ["    --safe-mode", ["parte senza i tuoi plugin, hook, skill, server MCP ed estensioni", "starts without your plugins, hooks, skills, MCP and extensions", "empieza sin tus plugins, hooks, skills, MCP ni extensiones", "startet ohne deine Plugins, Hooks, Skills, MCP, Erweiterungen"]],
    ["    --offline", ["usa la rete solo per il modello e per ciò che chiedi tu", "uses the network only for the model and what you ask for", "usa la red solo para el modelo y lo que pidas tú", "nutzt das Netz nur für das Modell und deine Anfragen"]],
    [["    --plugin-dir <cartella>", "    --plugin-dir <folder>", "    --plugin-dir <carpeta>", "    --plugin-dir <Ordner>"], ["prova un plugin da una cartella o un .zip, solo stavolta *", "tries a plugin from a folder or a .zip, this time only *", "prueba un plugin de una carpeta o un .zip, solo esta vez *", "testet ein Plugin (Ordner oder .zip), nur dieses Mal *"]],
    [["    --plugin-url <indirizzo>", "    --plugin-url <address>", "    --plugin-url <dirección>", "    --plugin-url <Adresse>"], ["prova un plugin da un repository Git o un .zip, solo stavolta", "tries a plugin from a Git repository or a .zip, this time only", "prueba un plugin de un repositorio Git o un .zip, solo esta vez", "testet ein Plugin (Git-Repository oder .zip), nur dieses Mal"]],
    ["    --tools <a,b>", ["lascia a Talos solo questi strumenti; none li toglie tutti", "leaves Talos only these tools; none removes them all", "deja a Talos solo estas herramientas; none las quita todas", "lässt Talos nur diese Werkzeuge; none entfernt alle"]],
    ["    --exclude-tools <a,b>", ["toglie a Talos gli strumenti indicati", "takes the named tools away from Talos", "quita a Talos las herramientas indicadas", "nimmt Talos die genannten Werkzeuge weg"]],
    ["    --dev", ["salta la guida iniziale (per chi sviluppa Talos)", "skips the first-run guide (for Talos developers)", "omite la guía inicial (para quien desarrolla Talos)", "überspringt die Einführung (für Talos-Entwickler)"]],
  ] },
  { title: ["ALTRO", "OTHER", "OTROS", "SONSTIGES"], rows: [
    ["-h, --help", ["mostra questo aiuto", "shows this help", "muestra esta ayuda", "zeigt diese Hilfe"]],
    ["-V, --version", ["mostra la versione", "shows the version", "muestra la versión", "zeigt die Version"]],
    ["    --", ["tutto ciò che segue è testo della richiesta", "everything after this is the request text", "todo lo que sigue es texto de la petición", "alles danach ist Text der Anfrage"]],
    ["    *", ["si può ripetere più volte", "can be repeated", "se puede repetir", "kann wiederholt werden"]],
  ] },
];

export function cliHelp(language: HelpLanguage = "it"): string {
  const column = HELP_COLUMN[language];
  const row = ([left, words]: Row): string => {
    const name = typeof left === "string" ? left : left[column];
    return `  ${name.padEnd(LEFT_WIDTH)} ${words[column]}`;
  };
  return [INTRO[column], ...HELP_SECTIONS.map(section => [section.title[column], ...section.rows.map(row)].join("\n")), CLOSING[column]].join("\n\n");
}
