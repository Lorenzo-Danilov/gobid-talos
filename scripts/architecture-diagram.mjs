import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { TOP, box, label, page, text, textWidth, wrap } from "./memory-diagram.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const W = 960;

export const ARCHITECTURE_TEXT = {
  en: {
    overview: {
      title: "Talos architecture",
      ui: "Where you use it", uiItems: ["terminal UI", "thin client", "VS Code \u00b7 Cursor", "SDK", "RPC", "HTTP \u00b7 WebSocket", "/remote"],
      models: "Models", modelItems: ["Anthropic, OpenAI, Google", "OpenRouter, xAI, DeepSeek", "Mistral, Together, NVIDIA", "Ollama, LM Studio", "any OpenAI-compatible API", "Claude Code, ChatGPT login"],
      loop: "Agent loop", loopNote: "one per session",
      steps: [["Compile context", "cached prefix + live context"], ["Stream the model", "writes start before the reply ends"], ["Check permissions", "mode, rules, reviewer, sandbox"], ["Run tools", "in parallel, in a JS kernel if needed"], ["Archive big outputs", "a short reference stays in the window"]],
      tools: "Tools", toolItems: ["files, shell, git", "web, browser, desktop", "memory, code map, vault", "plan, team, sub-agents"], extTitle: "Extensions", extItems: ["MCP servers", "plugins, skills, hooks"],
      request: "request", stream: "stream", call: "resolve \u00b7 execute", result: "results",
      disk: "On disk, per project", diskItems: ["sessions", "memory/", "code map", ".talosmem", "vault/", "plans", "tool map"],
    },
    turn: {
      title: "A turn built for the prompt cache",
      bars: "What the model receives, turn after turn", turnLabel: "turn",
      legend: ["read from cache: a fraction of the price", "new tokens", "live context: goal, plan, memory deltas"],
      cards: [
        ["Stable prefix", "The system prompt and the few native tools never change during a session, so the provider caches them once."],
        ["Live context goes last", "Goal, plan and memory changes travel after the cache breakpoint: updating them never invalidates the prefix."],
        ["History only grows", "Old messages are not rewritten. Big tool outputs become short references the moment they are archived."],
        ["Cache misses are explained", "Talos compares each request with the previous one and tells why the cache missed: model, tools or idle time."],
      ],
    },
    tools: {
      title: "Tools on demand",
      flow: "Hundreds of tools, a tiny prompt",
      steps: [
        ["resolve", "the model asks by capability, name or angle on the tool map"],
        ["contracts + revision", "exact input schemas, only for the tools it needs"],
        ["execute", "call: one tool \u00b7 program: async JavaScript with many tools"],
        ["result", "large outputs are archived and paged with output_page"],
      ],
      native: "in the prompt", catalog: "outside the prompt",
      nativeItems: ["resolve", "execute", "a few native tools"], catalogItems: ["built-ins", "MCP", "plugins", "extensions"],
      map: "Tool map", mapNote: "17 axes",
      axes: ["read", "write", "search", "file", "shell", "web", "browser", "desktop", "plan", "memory", "agents", "user", "extensions", "secrets", "automation", "code", "media"],
      query: "request", cone: "max_angle 60\u00b0",
      mapLines: ["Every tool has a position on named axes.", "A request is a direction: tools inside the", "cone come back ranked by cos \u03b8."],
    },
    team: {
      title: "Agents in parallel",
      lead: "Your session coordinates", leadNote: "task board, review, merge",
      board: [["T01", "API endpoint", "completed"], ["T02", "UI form", "running"], ["T03", "end-to-end test", "pending"]],
      engage: "team_engage", report: "team_report",
      workers: [["Collaborator A", "area: src/api", "own context and model", "git worktree talos/a"], ["Collaborator B", "area: src/ui", "own context and model", "git worktree talos/b"]],
      mailbox: "mailbox", say: "team_say", inbox: "team_inbox",
      notes: ["Overlapping areas without a worktree run one after another, never on the same files at once.", "Background shells wake the idle session when they finish: nobody polls.", "Other Talos sessions in the same folder can exchange messages with workspace_sessions."],
    },
    safety: {
      title: "Safety in layers",
      head: "Every action passes through every layer", action: "action", runs: "runs",
      layers: [
        ["Permission mode", "how much Talos may do on its own (Shift+Tab)"],
        ["Rules", "allow and deny patterns per tool, command and path"],
        ["Reviewer model", "in auto mode a second model answers allow, deny or ask"],
        ["Sandbox", "bubblewrap or sandbox-exec: writes only in the workspace, credentials hidden, network allowlist"],
        ["Vault", "secrets by name only, values as environment variables, any echo masked"],
        ["Commit check", "git add and commit are scanned for secrets before they run"],
      ],
      modes: ["normal", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"],
      always: "active in every mode",
    },
  },
  it: {
    overview: {
      title: "Architettura di Talos",
      ui: "Dove lo usi", uiItems: ["terminale", "client leggero", "VS Code \u00b7 Cursor", "SDK", "RPC", "HTTP \u00b7 WebSocket", "/remote"],
      models: "Modelli", modelItems: ["Anthropic, OpenAI, Google", "OpenRouter, xAI, DeepSeek", "Mistral, Together, NVIDIA", "Ollama, LM Studio", "ogni API compatibile OpenAI", "accesso Claude Code, ChatGPT"],
      loop: "Ciclo dell'agente", loopNote: "uno per sessione",
      steps: [["Compila il contesto", "prefisso in cache + contesto vivo"], ["Riceve il modello", "le scritture partono prima della fine"], ["Controlla i permessi", "modo, regole, revisore, sandbox"], ["Esegue gli strumenti", "in parallelo, in un kernel JS se serve"], ["Archivia gli output", "nella finestra resta un riferimento"]],
      tools: "Strumenti", toolItems: ["file, shell, git", "web, browser, desktop", "memoria, code map, vault", "piano, team, sub-agenti"], extTitle: "Estensioni", extItems: ["server MCP", "plugin, skill, hook"],
      request: "richiesta", stream: "stream", call: "resolve \u00b7 execute", result: "risultati",
      disk: "Su disco, per progetto", diskItems: ["sessioni", "memory/", "code map", ".talosmem", "vault/", "piani", "mappa strumenti"],
    },
    turn: {
      title: "Un turno pensato per la cache del prompt",
      bars: "Cosa riceve il modello, turno dopo turno", turnLabel: "turno",
      legend: ["letto dalla cache: una frazione del prezzo", "token nuovi", "contesto vivo: obiettivo, piano, novit\u00e0 di memoria"],
      cards: [
        ["Prefisso stabile", "Il prompt di sistema e i pochi strumenti nativi non cambiano durante la sessione: il provider li mette in cache una volta."],
        ["Il contesto vivo va in fondo", "Obiettivo, piano e novit\u00e0 di memoria viaggiano dopo il punto di cache: aggiornarli non invalida il prefisso."],
        ["La cronologia cresce soltanto", "I messaggi vecchi non vengono riscritti. Gli output grandi diventano riferimenti brevi appena archiviati."],
        ["I miss della cache si spiegano", "Talos confronta ogni richiesta con la precedente e dice perch\u00e9 la cache \u00e8 saltata: modello, strumenti o inattivit\u00e0."],
      ],
    },
    tools: {
      title: "Strumenti su richiesta",
      flow: "Centinaia di strumenti, un prompt minimo",
      steps: [
        ["resolve", "il modello chiede per capacit\u00e0, nome o angolo sulla mappa"],
        ["contratti + revisione", "schemi di input esatti, solo per gli strumenti che servono"],
        ["execute", "call: uno strumento \u00b7 program: JavaScript asincrono con pi\u00f9 strumenti"],
        ["risultato", "gli output grandi si archiviano e si sfogliano con output_page"],
      ],
      native: "nel prompt", catalog: "fuori dal prompt",
      nativeItems: ["resolve", "execute", "pochi strumenti nativi"], catalogItems: ["integrati", "MCP", "plugin", "estensioni"],
      map: "Mappa degli strumenti", mapNote: "17 assi",
      axes: ["lettura", "scrittura", "ricerca", "file", "shell", "rete", "browser", "desktop", "piano", "memoria", "agenti", "utente", "estensioni", "segreti", "automazione", "codice", "media"],
      query: "richiesta", cone: "max_angle 60\u00b0",
      mapLines: ["Ogni strumento ha una posizione su assi", "con un nome. Una richiesta \u00e8 una direzione:", "tornano quelli nel cono, ordinati per cos \u03b8."],
    },
    team: {
      title: "Agenti in parallelo",
      lead: "La tua sessione coordina", leadNote: "task board, revisione, merge",
      board: [["T01", "endpoint API", "completata"], ["T02", "form UI", "in corso"], ["T03", "test end-to-end", "in attesa"]],
      engage: "team_engage", report: "team_report",
      workers: [["Collaboratore A", "area: src/api", "contesto e modello propri", "git worktree talos/a"], ["Collaboratore B", "area: src/ui", "contesto e modello propri", "git worktree talos/b"]],
      mailbox: "casella", say: "team_say", inbox: "team_inbox",
      notes: ["Aree sovrapposte senza worktree girano una dopo l'altra, mai sugli stessi file insieme.", "Le shell in background svegliano la sessione quando finiscono: nessuno fa polling.", "Altre sessioni Talos nella stessa cartella si scambiano messaggi con workspace_sessions."],
    },
    safety: {
      title: "Sicurezza a strati",
      head: "Ogni azione passa da tutti gli strati", action: "azione", runs: "eseguita",
      layers: [
        ["Modo dei permessi", "quanto Talos pu\u00f2 fare da solo (Shift+Tab)"],
        ["Regole", "permessi e divieti per strumento, comando e percorso"],
        ["Modello revisore", "in modo auto un secondo modello risponde permetti, nega o chiedi"],
        ["Sandbox", "bubblewrap o sandbox-exec: scrive solo nel workspace, credenziali nascoste, rete in allowlist"],
        ["Vault", "segreti solo per nome, valori come variabili d'ambiente, ogni eco mascherato"],
        ["Controllo dei commit", "git add e commit vengono analizzati in cerca di segreti prima di partire"],
      ],
      modes: ["normal", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"],
      always: "attivi in ogni modo",
    },
  },
  es: {
    overview: {
      title: "Arquitectura de Talos",
      ui: "D\u00f3nde lo usas", uiItems: ["terminal", "cliente ligero", "VS Code \u00b7 Cursor", "SDK", "RPC", "HTTP \u00b7 WebSocket", "/remote"],
      models: "Modelos", modelItems: ["Anthropic, OpenAI, Google", "OpenRouter, xAI, DeepSeek", "Mistral, Together, NVIDIA", "Ollama, LM Studio", "cualquier API compatible", "acceso Claude Code, ChatGPT"],
      loop: "Bucle del agente", loopNote: "uno por sesi\u00f3n",
      steps: [["Compila el contexto", "prefijo en cach\u00e9 + contexto vivo"], ["Recibe el modelo", "las escrituras empiezan antes del final"], ["Revisa permisos", "modo, reglas, revisor, sandbox"], ["Ejecuta herramientas", "en paralelo, en un kernel JS si hace falta"], ["Archiva salidas", "en la ventana queda una referencia"]],
      tools: "Herramientas", toolItems: ["archivos, shell, git", "web, navegador, escritorio", "memoria, code map, vault", "plan, equipo, subagentes"], extTitle: "Extensiones", extItems: ["servidores MCP", "plugins, skills, hooks"],
      request: "petici\u00f3n", stream: "stream", call: "resolve \u00b7 execute", result: "resultados",
      disk: "En disco, por proyecto", diskItems: ["sesiones", "memory/", "code map", ".talosmem", "vault/", "planes", "mapa de herramientas"],
    },
    turn: {
      title: "Un turno pensado para la cach\u00e9 del prompt",
      bars: "Lo que recibe el modelo, turno tras turno", turnLabel: "turno",
      legend: ["le\u00eddo de la cach\u00e9: una fracci\u00f3n del precio", "tokens nuevos", "contexto vivo: objetivo, plan, cambios de memoria"],
      cards: [
        ["Prefijo estable", "El prompt de sistema y las pocas herramientas nativas no cambian en la sesi\u00f3n: el proveedor los guarda en cach\u00e9 una vez."],
        ["El contexto vivo va al final", "Objetivo, plan y cambios de memoria van tras el punto de cach\u00e9: actualizarlos nunca invalida el prefijo."],
        ["El historial solo crece", "Los mensajes viejos no se reescriben. Las salidas grandes se vuelven referencias cortas al archivarse."],
        ["Los fallos de cach\u00e9 se explican", "Talos compara cada petici\u00f3n con la anterior y dice por qu\u00e9 fall\u00f3 la cach\u00e9: modelo, herramientas o inactividad."],
      ],
    },
    tools: {
      title: "Herramientas bajo demanda",
      flow: "Cientos de herramientas, un prompt m\u00ednimo",
      steps: [
        ["resolve", "el modelo pide por capacidad, nombre o \u00e1ngulo en el mapa"],
        ["contratos + revisi\u00f3n", "esquemas de entrada exactos, solo de lo que necesita"],
        ["execute", "call: una herramienta \u00b7 program: JavaScript as\u00edncrono con varias"],
        ["resultado", "las salidas grandes se archivan y se paginan con output_page"],
      ],
      native: "en el prompt", catalog: "fuera del prompt",
      nativeItems: ["resolve", "execute", "pocas herramientas nativas"], catalogItems: ["integradas", "MCP", "plugins", "extensiones"],
      map: "Mapa de herramientas", mapNote: "17 ejes",
      axes: ["lectura", "escritura", "b\u00fasqueda", "archivo", "shell", "red", "navegador", "escritorio", "plan", "memoria", "agentes", "usuario", "extensiones", "secretos", "automatizaci\u00f3n", "c\u00f3digo", "medios"],
      query: "petici\u00f3n", cone: "max_angle 60\u00b0",
      mapLines: ["Cada herramienta tiene una posici\u00f3n en ejes", "con nombre. Una petici\u00f3n es una direcci\u00f3n:", "vuelven las del cono, ordenadas por cos \u03b8."],
    },
    team: {
      title: "Agentes en paralelo",
      lead: "Tu sesi\u00f3n coordina", leadNote: "tablero, revisi\u00f3n, merge",
      board: [["T01", "endpoint API", "completada"], ["T02", "formulario UI", "en curso"], ["T03", "test end-to-end", "pendiente"]],
      engage: "team_engage", report: "team_report",
      workers: [["Colaborador A", "\u00e1rea: src/api", "contexto y modelo propios", "git worktree talos/a"], ["Colaborador B", "\u00e1rea: src/ui", "contexto y modelo propios", "git worktree talos/b"]],
      mailbox: "buz\u00f3n", say: "team_say", inbox: "team_inbox",
      notes: ["\u00c1reas solapadas sin worktree se ejecutan una tras otra, nunca sobre los mismos archivos a la vez.", "Las shells en segundo plano despiertan la sesi\u00f3n al terminar: nadie hace polling.", "Otras sesiones de Talos en la misma carpeta se escriben con workspace_sessions."],
    },
    safety: {
      title: "Seguridad por capas",
      head: "Cada acci\u00f3n pasa por todas las capas", action: "acci\u00f3n", runs: "se ejecuta",
      layers: [
        ["Modo de permisos", "cu\u00e1nto puede hacer Talos por su cuenta (Shift+Tab)"],
        ["Reglas", "patrones de permitir y denegar por herramienta, comando y ruta"],
        ["Modelo revisor", "en modo auto un segundo modelo responde permitir, denegar o preguntar"],
        ["Sandbox", "bubblewrap o sandbox-exec: escribe solo en el workspace, credenciales ocultas, red en lista"],
        ["Vault", "secretos solo por nombre, valores como variables de entorno, eco enmascarado"],
        ["Control de commits", "git add y commit se analizan en busca de secretos antes de ejecutarse"],
      ],
      modes: ["normal", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"],
      always: "activas en todos los modos",
    },
  },
  de: {
    overview: {
      title: "Architektur von Talos",
      ui: "Wo du es nutzt", uiItems: ["Terminal", "Thin Client", "VS Code \u00b7 Cursor", "SDK", "RPC", "HTTP \u00b7 WebSocket", "/remote"],
      models: "Modelle", modelItems: ["Anthropic, OpenAI, Google", "OpenRouter, xAI, DeepSeek", "Mistral, Together, NVIDIA", "Ollama, LM Studio", "jede OpenAI-kompatible API", "Login Claude Code, ChatGPT"],
      loop: "Agentenschleife", loopNote: "eine pro Sitzung",
      steps: [["Kontext bauen", "gecachter Pr\u00e4fix + Live-Kontext"], ["Modell streamen", "Schreiben beginnt vor dem Ende"], ["Rechte pr\u00fcfen", "Modus, Regeln, Pr\u00fcfer, Sandbox"], ["Werkzeuge ausf\u00fchren", "parallel, bei Bedarf im JS-Kernel"], ["Ausgaben auslagern", "im Fenster bleibt ein Verweis"]],
      tools: "Werkzeuge", toolItems: ["Dateien, Shell, git", "Web, Browser, Desktop", "Speicher, Code-Map, Vault", "Plan, Team, Sub-Agenten"], extTitle: "Erweiterungen", extItems: ["MCP-Server", "Plugins, Skills, Hooks"],
      request: "Anfrage", stream: "Stream", call: "resolve \u00b7 execute", result: "Ergebnisse",
      disk: "Auf der Platte, pro Projekt", diskItems: ["Sitzungen", "memory/", "Code-Map", ".talosmem", "vault/", "Pl\u00e4ne", "Werkzeugkarte"],
    },
    turn: {
      title: "Eine Runde, gebaut f\u00fcr den Prompt-Cache",
      bars: "Was das Modell Runde f\u00fcr Runde erh\u00e4lt", turnLabel: "Runde",
      legend: ["aus dem Cache: ein Bruchteil des Preises", "neue Tokens", "Live-Kontext: Ziel, Plan, Speicher\u00e4nderungen"],
      cards: [
        ["Stabiler Pr\u00e4fix", "Systemprompt und die wenigen nativen Werkzeuge \u00e4ndern sich in der Sitzung nicht: der Anbieter cacht sie einmal."],
        ["Live-Kontext kommt zuletzt", "Ziel, Plan und Speicher\u00e4nderungen stehen hinter dem Cache-Punkt: ihr Update macht den Pr\u00e4fix nie ung\u00fcltig."],
        ["Der Verlauf w\u00e4chst nur", "Alte Nachrichten werden nicht umgeschrieben. Gro\u00dfe Ausgaben werden beim Auslagern zu kurzen Verweisen."],
        ["Cache-Fehler werden erkl\u00e4rt", "Talos vergleicht jede Anfrage mit der vorigen und nennt den Grund: Modell, Werkzeuge oder Leerlauf."],
      ],
    },
    tools: {
      title: "Werkzeuge auf Abruf",
      flow: "Hunderte Werkzeuge, ein winziger Prompt",
      steps: [
        ["resolve", "das Modell fragt nach F\u00e4higkeit, Name oder Winkel auf der Karte"],
        ["Vertr\u00e4ge + Revision", "exakte Eingabeschemas, nur f\u00fcr ben\u00f6tigte Werkzeuge"],
        ["execute", "call: ein Werkzeug \u00b7 program: asynchrones JavaScript mit vielen"],
        ["Ergebnis", "gro\u00dfe Ausgaben werden ausgelagert und mit output_page gebl\u00e4ttert"],
      ],
      native: "im Prompt", catalog: "au\u00dferhalb des Prompts",
      nativeItems: ["resolve", "execute", "wenige native Werkzeuge"], catalogItems: ["eingebaut", "MCP", "Plugins", "Erweiterungen"],
      map: "Werkzeugkarte", mapNote: "17 Achsen",
      axes: ["Lesen", "Schreiben", "Suche", "Datei", "Shell", "Netz", "Browser", "Desktop", "Plan", "Speicher", "Agenten", "Nutzer", "Erweiterungen", "Geheimnisse", "Automation", "Code", "Medien"],
      query: "Anfrage", cone: "max_angle 60\u00b0",
      mapLines: ["Jedes Werkzeug hat eine Position auf", "benannten Achsen. Eine Anfrage ist eine", "Richtung: Treffer im Kegel nach cos \u03b8."],
    },
    team: {
      title: "Agenten parallel",
      lead: "Deine Sitzung koordiniert", leadNote: "Board, Review, Merge",
      board: [["T01", "API-Endpunkt", "erledigt"], ["T02", "UI-Formular", "l\u00e4uft"], ["T03", "End-to-End-Test", "wartet"]],
      engage: "team_engage", report: "team_report",
      workers: [["Mitarbeiter A", "Bereich: src/api", "eigener Kontext und Modell", "git worktree talos/a"], ["Mitarbeiter B", "Bereich: src/ui", "eigener Kontext und Modell", "git worktree talos/b"]],
      mailbox: "Postfach", say: "team_say", inbox: "team_inbox",
      notes: ["\u00dcberlappende Bereiche ohne Worktree laufen nacheinander, nie gleichzeitig auf denselben Dateien.", "Hintergrund-Shells wecken die Sitzung, wenn sie fertig sind: niemand pollt.", "Andere Talos-Sitzungen im selben Ordner schreiben sich mit workspace_sessions."],
    },
    safety: {
      title: "Sicherheit in Schichten",
      head: "Jede Aktion passiert jede Schicht", action: "Aktion", runs: "l\u00e4uft",
      layers: [
        ["Berechtigungsmodus", "wie viel Talos allein tun darf (Shift+Tab)"],
        ["Regeln", "Erlauben- und Verbieten-Muster pro Werkzeug, Befehl und Pfad"],
        ["Pr\u00fcfmodell", "im Modus auto antwortet ein zweites Modell: erlauben, ablehnen oder fragen"],
        ["Sandbox", "bubblewrap oder sandbox-exec: schreibt nur im Workspace, Zugangsdaten verborgen, Netz-Allowlist"],
        ["Vault", "Geheimnisse nur per Name, Werte als Umgebungsvariablen, Echo maskiert"],
        ["Commit-Pr\u00fcfung", "git add und commit werden vor dem Start auf Geheimnisse gepr\u00fcft"],
      ],
      modes: ["normal", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"],
      always: "in jedem Modus aktiv",
    },
  },
};

const y0 = TOP;

function arrow(x1, y1, x2, y2, accent = false) {
  return `<path d="M${x1} ${y1} L${x2} ${y2}" class="${accent ? "line-accent" : "line"}" stroke-width="1.5" fill="none" marker-end="url(#${accent ? "arrow-accent" : "arrow"})"/>`;
}

function chips(x, y, items, { kind = "", mono = false, gap = 8 } = {}) {
  const out = [];
  let at = x;
  for (const item of items) {
    out.push(label(at, y, item, { kind, mono }));
    at += Math.round(textWidth(item, 12, mono) + 16) + gap;
  }
  return { svg: out.join("\n"), end: at - gap };
}

function bullets(x, y, lines, { step = 21, size = 12.5, cls = "muted", dot = "muted" } = {}) {
  return lines.map((line, index) => [
    `<circle cx="${x + 3}" cy="${y + index * step - 4}" r="2.5" class="${dot}"/>`,
    text(x + 14, y + index * step, line, { size, cls }),
  ].join("\n")).join("\n");
}

function numbered(cx, cy, n, cls = "accent") {
  return [
    `<circle cx="${cx}" cy="${cy}" r="11" class="${cls} pulse" style="animation-delay:${(n - 1) * 1}s"/>`,
    `<text x="${cx}" y="${cy + 4}" font-size="12" font-weight="600" text-anchor="middle" style="fill:var(--canvas)">${n}</text>`,
  ].join("\n");
}

function finish(parts) {
  parts.push("</svg>");
  return parts.join("\n") + "\n";
}

export function renderOverview(t) {
  const height = y0 + 612;
  const parts = page(W, height, t.title);
  parts.push(box(0, y0, W, 86, t.ui), chips(16, y0 + 63, t.uiItems, { kind: "accent" }).svg);
  parts.push(arrow(W / 2 - 8, y0 + 90, W / 2 - 8, y0 + 116), arrow(W / 2 + 8, y0 + 116, W / 2 + 8, y0 + 90, true));
  const r = y0 + 122, h = 330, side = 236, gap = 72, mid = W - 2 * side - 2 * gap;
  const cx = side + gap;
  parts.push(box(0, r, side, h, t.models));
  parts.push(bullets(16, r + 70, t.modelItems, { step: 24, size: 12.5, cls: "fg", dot: "done" }));
  parts.push(box(cx, r, mid, h, t.loop, { note: t.loopNote }));
  t.steps.forEach(([name, detail], index) => {
    const sy = r + 58 + index * 54;
    parts.push(numbered(cx + 28, sy + 8, index + 1), text(cx + 48, sy + 6, name, { size: 14, weight: 600 }), text(cx + 48, sy + 25, detail, { size: 12, cls: "muted" }));
  });
  const loopX = cx + mid - 18;
  parts.push(`<path d="M${loopX - 10} ${r + 58 + 4 * 54 + 8} H${loopX} V${r + 66} H${loopX - 8}" class="line-accent" stroke-width="1.5" fill="none" stroke-dasharray="4 3" marker-end="url(#arrow-accent)"/>`);
  const rx = cx + mid + gap;
  parts.push(box(rx, r, side, h, t.tools));
  parts.push(bullets(rx + 16, r + 70, t.toolItems, { step: 24, size: 12.5, cls: "fg", dot: "success" }));
  parts.push(`<line x1="${rx + 16}" y1="${r + 178.5}" x2="${rx + side - 16}" y2="${r + 178.5}" class="sep"/>`, text(rx + 16, r + 204, t.extTitle, { size: 13, weight: 600 }));
  parts.push(bullets(rx + 16, r + 232, t.extItems, { step: 24, size: 12.5, cls: "fg", dot: "attention" }));
  const ly = r + 150;
  parts.push(
    arrow(cx - 6, ly, side + 6, ly), text(side + gap / 2, ly - 8, t.request, { size: 11, cls: "muted", anchor: "middle" }),
    arrow(side + 6, ly + 26, cx - 6, ly + 26, true), text(side + gap / 2, ly + 44, t.stream, { size: 11, cls: "accent", anchor: "middle" }),
    arrow(cx + mid + 6, ly, rx - 6, ly), text(cx + mid + gap / 2, ly - 8, t.call.split(" \u00b7 ")[0], { size: 11, cls: "muted", anchor: "middle", mono: true }),
    arrow(rx - 6, ly + 26, cx + mid + 6, ly + 26, true), text(cx + mid + gap / 2, ly + 44, t.result, { size: 11, cls: "accent", anchor: "middle" }),
    text(cx + mid + gap / 2, ly + 13 + 4, t.call.split(" \u00b7 ")[1], { size: 11, cls: "muted", anchor: "middle", mono: true }),
  );
  const d = r + h + 34;
  parts.push(arrow(W / 2 - 8, r + h + 4, W / 2 - 8, d - 4), arrow(W / 2 + 8, d - 4, W / 2 + 8, r + h + 4, true));
  parts.push(box(0, d, W, 86, t.disk), chips(16, d + 63, t.diskItems, { mono: true }).svg);
  return finish(parts);
}

export function renderTurn(t) {
  const height = y0 + 486;
  const parts = page(W, height, t.title);
  parts.push(box(0, y0, W, 254, t.bars));
  const barX = 90, barW = W - barX - 16;
  const turns = [[0, 0.26, 0.05], [0.31, 0.14, 0.05], [0.45, 0.16, 0.05], [0.61, 0.12, 0.05]];
  turns.forEach(([cached, fresh, live], index) => {
    const y = y0 + 64 + index * 34;
    parts.push(text(16, y + 12, `${t.turnLabel} ${index + 1}`, { size: 12.5, cls: "muted" }));
    parts.push(`<rect x="${barX}" y="${y}" width="${barW}" height="16" rx="4" class="track" opacity="0.5"/>`);
    let x = barX;
    for (const [share, cls] of [[cached, "success"], [fresh, "attention"], [live, "done"]]) {
      if (!share) continue;
      const w = barW * share;
      parts.push(`<rect x="${x.toFixed(1)}" y="${y}" width="${(w - 2).toFixed(1)}" height="16" rx="3" class="${cls}"/>`);
      x += w;
    }
  });
  const cut = barX + barW * 0.61;
  parts.push(`<line x1="${cut.toFixed(1) - 1}" y1="${y0 + 56}" x2="${cut.toFixed(1) - 1}" y2="${y0 + 196}" class="line" stroke-dasharray="3 3"/>`);
  let lx = 16;
  t.legend.forEach((name, index) => {
    parts.push(`<rect x="${lx}" y="${y0 + 216}" width="12" height="12" rx="3" class="${["success", "attention", "done"][index]}"/>`, text(lx + 20, y0 + 226, name, { size: 12.5, cls: "muted" }));
    lx += 20 + textWidth(name, 12.5, false) + 30;
  });
  const cw = (W - 16) / 2, ch = 96;
  t.cards.forEach(([name, detail], index) => {
    const x = (index % 2) * (cw + 16), y = y0 + 276 + Math.floor(index / 2) * (ch + 16);
    parts.push(
      `<rect x="${x + 0.5}" y="${y + 0.5}" width="${cw - 1}" height="${ch - 1}" rx="6" class="box"/>`,
      numbered(x + 26, y + 28, index + 1, ["success", "done", "attention", "accent"][index]),
      text(x + 46, y + 33, name, { size: 14.5, weight: 600 }),
      ...wrap(detail, 72).slice(0, 2).map((line, row) => text(x + 16, y + 62 + row * 19, line, { size: 12.5, cls: "muted" })),
    );
  });
  return finish(parts);
}

export function renderTools(t) {
  const height = y0 + 520;
  const parts = page(W, height, t.title);
  const lw = 540;
  parts.push(box(0, y0, lw, 520, t.flow));
  const strip = y0 + 62;
  parts.push(text(16, strip + 4, t.native, { size: 11.5, weight: 600, cls: "muted" }), chips(16, strip + 24, t.nativeItems, { kind: "accent", mono: true }).svg);
  parts.push(text(16, strip + 56, t.catalog, { size: 11.5, weight: 600, cls: "muted" }), chips(16, strip + 76, t.catalogItems, { gap: 8 }).svg);
  const stepH = 68, stepGap = 18, top = y0 + 176;
  t.steps.forEach(([name, detail], index) => {
    const y = top + index * (stepH + stepGap);
    parts.push(
      `<rect x="16.5" y="${y + 0.5}" width="${lw - 33}" height="${stepH - 1}" rx="6" class="box"/>`,
      numbered(42, y + 26, index + 1),
      text(62, y + 31, name, { size: 14.5, weight: 600, mono: index !== 1 && index !== 3 }),
      ...wrap(detail, 66).slice(0, 2).map((line, row) => text(62, y + 52 + row * 17, line, { size: 12.5, cls: "muted" })),
    );
    if (index < t.steps.length - 1) parts.push(arrow(42, y + stepH + 2, 42, y + stepH + stepGap - 2, true));
  });
  const mx = lw + 16, mw = W - mx;
  parts.push(box(mx, y0, mw, 520, t.map, { note: t.mapNote }));
  const cx = mx + mw / 2, cy = y0 + 236, rad = 124;
  const axes = t.axes.length, angle = index => -Math.PI / 2 + index * 2 * Math.PI / axes;
  const point = (a, r) => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  parts.push(`<circle cx="${cx}" cy="${cy}" r="${rad}" class="topic"/>`, `<circle cx="${cx}" cy="${cy}" r="${rad / 2}" fill="none" class="line" stroke-opacity="0.35"/>`);
  for (let i = 0; i < axes; i++) {
    const [x, y] = point(angle(i), rad);
    parts.push(`<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="line" stroke-opacity="0.3"/>`);
  }
  const shown = [0, 2, 4, 5, 9, 13, 15];
  for (const i of shown) {
    const a = angle(i), [x, y] = point(a, rad + 14);
    const anchor = Math.abs(Math.cos(a)) < 0.2 ? "middle" : Math.cos(a) > 0 ? "start" : "end";
    parts.push(text(x.toFixed(1), (y + 4).toFixed(1), t.axes[i], { size: 11, cls: "muted", anchor }));
  }
  const q = angle(15) + 0.12, half = Math.PI / 6;
  const [ax, ay] = point(q - half, rad), [bx, by] = point(q + half, rad);
  parts.push(`<path d="M${cx} ${cy} L${ax.toFixed(1)} ${ay.toFixed(1)} A${rad} ${rad} 0 0 1 ${bx.toFixed(1)} ${by.toFixed(1)} Z" class="label-accent" fill-opacity="0.8" stroke-dasharray="4 3"/>`);
  const dots = [[0.3, 92], [1.2, 70], [1.9, 104], [2.6, 58], [3.3, 96], [3.9, 76], [4.4, 108], [5.4, 50], [q - 0.25, 98], [q + 0.1, 66], [q + 0.35, 110], [q - 0.05, 40]];
  dots.forEach(([a, r], index) => {
    const [x, y] = point(a, r), hit = index >= 8;
    parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${hit ? 6 : 5}" class="${hit ? "accent twinkle" : "neutral"} dot-ring" stroke-width="2" style="animation-delay:${index * 0.3}s"/>`);
  });
  const [qx, qy] = point(q, rad - 6);
  parts.push(`<path d="M${cx} ${cy} L${qx.toFixed(1)} ${qy.toFixed(1)}" class="line-accent" stroke-width="2" marker-end="url(#arrow-accent)"/>`);
  parts.push(label(cx - 52, y0 + 404, t.query, { kind: "accent", anchor: "middle" }), label(cx + 62, y0 + 404, t.cone, { anchor: "middle", mono: true }));
  t.mapLines.forEach((line, index) => parts.push(text(mx + 16, y0 + 446 + index * 19, line, { size: 12.5, cls: "muted" })));
  return finish(parts);
}

export function renderTeam(t) {
  const height = y0 + 520;
  const parts = page(W, height, t.title);
  const lw = 440, lx = (W - lw) / 2;
  parts.push(box(lx, y0, lw, 176, t.lead, { note: t.leadNote }));
  const state = { 0: ["success", "\u2713"], 1: ["attention", "\u25cf"], 2: ["neutral", "\u25cb"] };
  t.board.forEach(([id, name, status], index) => {
    const y = y0 + 64 + index * 34;
    const [cls] = state[index];
    parts.push(`<circle cx="${lx + 24}" cy="${y + 2}" r="5" class="${cls}"/>`, text(lx + 38, y + 7, id, { size: 12.5, weight: 600, mono: true }), text(lx + 80, y + 7, name, { size: 13 }));
    parts.push(label(lx + lw - 16 - Math.round(textWidth(status, 12, false) + 16), y + 3, status, { kind: index === 0 ? "" : index === 1 ? "attention" : "" }));
  });
  const wy = y0 + 250, ww = 360, wh = 146;
  const wx = [0, W - ww];
  t.workers.forEach(([name, area, context, tree], index) => {
    const x = wx[index];
    parts.push(box(x, wy, ww, wh, name));
    parts.push(text(x + 16, wy + 66, area, { size: 13, mono: true }), bullets(x + 16, wy + 96, [context, tree], { step: 22, size: 12.5, cls: "muted", dot: index ? "done" : "success" }));
  });
  const left = wx[0] + ww / 2, right = wx[1] + ww / 2;
  parts.push(
    `<path d="M${lx + 40} ${y0 + 180} C${lx + 40} ${y0 + 214} ${left} ${y0 + 206} ${left} ${wy - 6}" class="line" stroke-width="1.5" fill="none" marker-end="url(#arrow)"/>`,
    `<path d="M${lx + lw - 40} ${y0 + 180} C${lx + lw - 40} ${y0 + 214} ${right} ${y0 + 206} ${right} ${wy - 6}" class="line" stroke-width="1.5" fill="none" marker-end="url(#arrow)"/>`,
    label(left - 46, y0 + 224, t.engage, { anchor: "middle", mono: true }), label(right + 46, y0 + 224, t.engage, { anchor: "middle", mono: true }),
  );
  const mbx = W / 2, mby = wy + wh / 2;
  parts.push(
    `<rect x="${mbx - 58}" y="${mby - 26}" width="116" height="52" rx="6" class="label-attention"/>`,
    `<path d="M${mbx - 12} ${mby - 14} h24 v14 h-24 z M${mbx - 12} ${mby - 14} l12 8 l12 -8" fill="none" class="line" style="stroke:var(--attention)" stroke-width="1.4"/>`,
    text(mbx, mby + 18, t.mailbox, { size: 12, weight: 600, cls: "attention", anchor: "middle" }),
    arrow(ww + 6, mby - 10, mbx - 64, mby - 10, true), text((ww + mbx - 58) / 2, mby - 18, t.say, { size: 11, cls: "accent", anchor: "middle", mono: true }),
    arrow(mbx - 64, mby + 10, ww + 6, mby + 10), text((ww + mbx - 58) / 2, mby + 26, t.inbox, { size: 11, cls: "muted", anchor: "middle", mono: true }),
    arrow(W - ww - 6, mby - 10, mbx + 64, mby - 10, true), text((W - ww + mbx + 58) / 2, mby - 18, t.say, { size: 11, cls: "accent", anchor: "middle", mono: true }),
    arrow(mbx + 64, mby + 10, W - ww - 6, mby + 10), text((W - ww + mbx + 58) / 2, mby + 26, t.inbox, { size: 11, cls: "muted", anchor: "middle", mono: true }),
  );
  parts.push(
    `<path d="M${left + 60} ${wy - 4} C${left + 60} ${y0 + 226} ${lx + 120} ${y0 + 214} ${lx + 120} ${y0 + 182}" class="line-accent" stroke-width="1.5" stroke-dasharray="4 3" fill="none" marker-end="url(#arrow-accent)"/>`,
    `<path d="M${right - 60} ${wy - 4} C${right - 60} ${y0 + 226} ${lx + lw - 120} ${y0 + 214} ${lx + lw - 120} ${y0 + 182}" class="line-accent" stroke-width="1.5" stroke-dasharray="4 3" fill="none" marker-end="url(#arrow-accent)"/>`,
    label(W / 2, y0 + 212, t.report, { kind: "accent", anchor: "middle", mono: true }),
  );
  const ny = wy + wh + 24;
  parts.push(`<rect x="0.5" y="${ny + 0.5}" width="${W - 1}" height="${height - ny - 1}" rx="6" class="box"/>`);
  parts.push(bullets(16, ny + 30, t.notes, { step: 24, size: 13, cls: "fg" }));
  return finish(parts);
}

export function renderSafety(t) {
  const rowH = 62, height = y0 + 40 + t.layers.length * rowH + 50;
  const parts = page(W, height, t.title);
  const bx = 100, bw = W - bx;
  parts.push(box(bx, y0, bw, 40 + t.layers.length * rowH, t.head));
  const classes = ["accent", "accent", "done", "success", "danger", "attention"];
  t.layers.forEach(([name, detail], index) => {
    const y = y0 + 40 + index * rowH;
    if (index) parts.push(`<line x1="${bx}" y1="${y + 0.5}" x2="${W}" y2="${y + 0.5}" class="sep"/>`);
    parts.push(
      `<path d="M${bx + 26} ${y + 14} l11 4 v8 q0 9 -11 14 q-11 -5 -11 -14 v-8 z" class="${classes[index]} pulse" style="animation-delay:${index * 0.8}s"/>`,
      text(bx + 26, y + 33, String(index + 1), { size: 11, weight: 700, anchor: "middle", cls: "canvas" }),
      text(bx + 52, y + 26, name, { size: 14, weight: 600 }),
      text(bx + 52, y + 46, detail, { size: 12.5, cls: "muted" }),
    );
    if (index === 0) {
      const width = t.modes.reduce((sum, mode) => sum + Math.round(textWidth(mode, 12, true) + 16) + 6, -6);
      parts.push(chips(W - 16 - width, y + 22, t.modes, { mono: true, gap: 6 }).svg);
    }
  });
  const bottom = y0 + 40 + t.layers.length * rowH;
  parts.push(
    `<path d="M46 ${y0 + 30} V${bottom + 6}" class="line-accent" stroke-width="2" fill="none" marker-end="url(#arrow-accent)"/>`,
    label(46, y0 + 14, t.action, { kind: "accent", anchor: "middle" }),
    label(46, bottom + 30, t.runs, { kind: "accent", anchor: "middle" }),
    `<path d="M${bx + 8} ${y0 + 40 + rowH + 8} V${bottom - 8}" class="line" style="stroke:var(--success)" stroke-width="3" stroke-linecap="round"/>`,
    `<path d="M${bx + 8} ${bottom + 24} h18" class="line" style="stroke:var(--success)" stroke-width="3" stroke-linecap="round"/>`,
    text(bx + 34, bottom + 29, t.always, { size: 12.5, cls: "muted" }),
  );
  return finish(parts);
}

export const DIAGRAMS = { overview: renderOverview, turn: renderTurn, tools: renderTools, team: renderTeam, safety: renderSafety };
export const architectureDiagramPath = (name, lang) => join(root, "assets", "architecture", `${name}.${lang}.svg`);

export function architectureFiles() {
  return Object.keys(ARCHITECTURE_TEXT).flatMap(lang => Object.entries(DIAGRAMS).map(([name, render]) => [architectureDiagramPath(name, lang), render(ARCHITECTURE_TEXT[lang][name])]));
}

function main() {
  const check = process.argv.includes("--check");
  const stale = [];
  for (const [path, svg] of architectureFiles()) {
    let current = "";
    try { current = readFileSync(path, "utf8"); } catch { }
    if (current === svg) continue;
    if (check) { stale.push(path); continue; }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, svg);
  }
  if (check && stale.length) { console.error(`architecture diagrams out of date: ${stale.join(", ")}`); process.exit(1); }
  console.log(check ? "architecture diagrams up to date" : "architecture diagrams written");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
