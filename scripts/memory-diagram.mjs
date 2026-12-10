import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const MEMORY_TEXT = {
  en: {
    title: "How Talos remembers",
    subtitle: "What the model reads in this turn, what stays on disk, and how it comes back.",
    window: "MODEL WINDOW", windowNote: "\u201cactive\u201d in the footer: sent to the model every turn",
    disk: "ON DISK", diskNote: "~/.talos/projects/<project>/  \u2014  \u201carchive\u201d in the footer",
    pinned: ["Always loaded", "system prompt, AGENTS.md, MEMORY.md index, goal and plan"],
    active: [
      ["Recent turns", "your messages, answers, latest tool results"],
      ["Summaries and references", "compacted history, ids of archived outputs"],
      ["Recalled memories", "full memory files, read only when relevant"],
      ["Code context", "code map search results and wiki notes"],
      ["Tool calls", "commands refer to secrets only by name"],
    ],
    stores: [
      ["sessions/", "every turn as a tree: /rewind, resume, branches"],
      ["archived tool outputs", "large old outputs, full text kept by id"],
      ["memory/", "one .md per fact: user, feedback, project, reference"],
      ["code-wiki/", "code map graph and notes, refreshed on change"],
      ["vault/", "secrets, AES-256-GCM, key file readable only by you"],
    ],
    out: ["compaction", "demote", "memory_save", "build \u00b7 note", "names only"],
    back: ["recall", "output_page", "memory_read", "code_map", "env for commands"],
    footer: "active = what the model reads now and pays for  \u00b7  archive = kept outside the window, can exceed it, recovered on demand",
    vault: "Secret values never enter the context: commands get them as environment variables and their output is masked.",
  },
  it: {
    title: "Come ricorda Talos",
    subtitle: "Cosa legge il modello in questo turno, cosa resta su disco e come torna indietro.",
    window: "FINESTRA DEL MODELLO", windowNote: "\u201cattivo\u201d nel footer: inviato al modello a ogni turno",
    disk: "SU DISCO", diskNote: "~/.talos/projects/<progetto>/  \u2014  \u201carchivio\u201d nel footer",
    pinned: ["Sempre caricato", "prompt di sistema, AGENTS.md, indice MEMORY.md, obiettivo e piano"],
    active: [
      ["Turni recenti", "messaggi, risposte, ultimi risultati degli strumenti"],
      ["Riassunti e riferimenti", "cronologia compattata, id degli output archiviati"],
      ["Memorie richiamate", "file di memoria interi, letti solo se servono"],
      ["Contesto del codice", "risultati della code map e note della wiki"],
      ["Chiamate agli strumenti", "i comandi citano i segreti solo per nome"],
    ],
    stores: [
      ["sessions/", "ogni turno in un albero: /rewind, ripresa, rami"],
      ["output archiviati", "output vecchi e grandi, testo intero per id"],
      ["memory/", "un .md per fatto: user, feedback, project, reference"],
      ["code-wiki/", "grafo della code map e note, aggiornato da solo"],
      ["vault/", "segreti, AES-256-GCM, chiave leggibile solo da te"],
    ],
    out: ["compattazione", "archiviazione", "memory_save", "build \u00b7 note", "solo i nomi"],
    back: ["recall", "output_page", "memory_read", "code_map", "env ai comandi"],
    footer: "attivo = cio' che il modello legge ora e paghi  \u00b7  archivio = fuori dalla finestra, puo' superarla, si recupera quando serve",
    vault: "I valori segreti non entrano mai nel contesto: i comandi li ricevono come variabili d'ambiente e il loro output e' mascherato.",
  },
  es: {
    title: "C\u00f3mo recuerda Talos",
    subtitle: "Qu\u00e9 lee el modelo en este turno, qu\u00e9 queda en disco y c\u00f3mo vuelve.",
    window: "VENTANA DEL MODELO", windowNote: "\u201cactivos\u201d en el pie: se env\u00eda al modelo en cada turno",
    disk: "EN DISCO", diskNote: "~/.talos/projects/<proyecto>/  \u2014  \u201carchivo\u201d en el pie",
    pinned: ["Siempre cargado", "prompt, AGENTS.md, \u00edndice MEMORY.md, objetivo y plan"],
    active: [
      ["Turnos recientes", "mensajes, respuestas, \u00faltimos resultados"],
      ["Res\u00famenes y referencias", "historial compactado, ids de salidas archivadas"],
      ["Memorias recuperadas", "archivos de memoria completos, solo si hacen falta"],
      ["Contexto del c\u00f3digo", "resultados del code map y notas de la wiki"],
      ["Llamadas a herramientas", "los comandos citan secretos solo por nombre"],
    ],
    stores: [
      ["sessions/", "cada turno en un \u00e1rbol: /rewind, reanudar, ramas"],
      ["salidas archivadas", "salidas viejas y grandes, texto completo por id"],
      ["memory/", "un .md por dato: user, feedback, project, reference"],
      ["code-wiki/", "grafo del code map y notas, se actualiza solo"],
      ["vault/", "secretos, AES-256-GCM, clave legible solo por ti"],
    ],
    out: ["compactaci\u00f3n", "archivado", "memory_save", "build \u00b7 note", "solo nombres"],
    back: ["recall", "output_page", "memory_read", "code_map", "env a comandos"],
    footer: "activos = lo que el modelo lee ahora y pagas  \u00b7  archivo = fuera de la ventana, puede superarla, se recupera cuando hace falta",
    vault: "Los valores secretos nunca entran en el contexto: los comandos los reciben como variables de entorno y su salida se enmascara.",
  },
  de: {
    title: "Wie Talos sich erinnert",
    subtitle: "Was das Modell in dieser Runde liest, was auf der Platte bleibt und wie es zur\u00fcckkommt.",
    window: "MODELLFENSTER", windowNote: "\u201eaktiv\u201c in der Fu\u00dfzeile: geht jede Runde ans Modell",
    disk: "AUF DER PLATTE", diskNote: "~/.talos/projects/<projekt>/  \u2014  \u201eArchiv\u201c in der Fu\u00dfzeile",
    pinned: ["Immer geladen", "Systemprompt, AGENTS.md, MEMORY.md-Index, Ziel und Plan"],
    active: [
      ["Letzte Runden", "Nachrichten, Antworten, letzte Werkzeugergebnisse"],
      ["Zusammenfassungen, Verweise", "kompakter Verlauf, IDs archivierter Ausgaben"],
      ["Abgerufene Erinnerungen", "ganze Speicherdateien, nur bei Bedarf gelesen"],
      ["Code-Kontext", "Code-Map-Treffer und Wiki-Notizen"],
      ["Werkzeugaufrufe", "Befehle nennen Geheimnisse nur beim Namen"],
    ],
    stores: [
      ["sessions/", "jede Runde als Baum: /rewind, Fortsetzen, Zweige"],
      ["archivierte Ausgaben", "alte gro\u00dfe Ausgaben, voller Text per ID"],
      ["memory/", "eine .md pro Fakt: user, feedback, project, reference"],
      ["code-wiki/", "Code-Map-Graph und Notizen, aktualisiert sich selbst"],
      ["vault/", "Geheimnisse, AES-256-GCM, Schl\u00fcssel nur f\u00fcr dich lesbar"],
    ],
    out: ["Kompaktierung", "Auslagerung", "memory_save", "build \u00b7 note", "nur Namen"],
    back: ["recall", "output_page", "memory_read", "code_map", "Env f\u00fcr Befehle"],
    footer: "aktiv = was das Modell jetzt liest und du bezahlst  \u00b7  Archiv = au\u00dferhalb des Fensters, darf es \u00fcbersteigen, bei Bedarf geholt",
    vault: "Geheime Werte kommen nie in den Kontext: Befehle erhalten sie als Umgebungsvariablen, ihre Ausgabe wird maskiert.",
  },
};

const escape = value => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function renderMemoryDiagram(t) {
  const width = 960, height = 748, rowY = index => 236 + index * 86, rowH = 70;
  const left = { x: 28, w: 380 }, right = { x: 552, w: 380 };
  const colors = ["#FEC426", "#58A6FF", "#3FB950", "#BC8CFF", "#F85149"];
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escape(t.title)}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif">`,
    "<defs>",
    '<linearGradient id="card" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#161B22"/><stop offset="1" stop-color="#0D1117"/></linearGradient>',
    '<marker id="to" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#8B949E"/></marker>',
    '<marker id="back" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#FEC426"/></marker>',
    "</defs>",
    `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="16" fill="url(#card)" stroke="#30363D"/>`,
    `<text x="28" y="42" font-size="21" font-weight="700" fill="#E6EDF3">${escape(t.title)}</text>`,
    `<text x="28" y="66" font-size="13" fill="#8B949E">${escape(t.subtitle)}</text>`,
    `<rect x="${left.x - 8}" y="92" width="${left.w + 16}" height="560" rx="12" fill="#FEC426" fill-opacity="0.06" stroke="#FEC426" stroke-opacity="0.55"/>`,
    `<text x="${left.x + 4}" y="116" font-size="12" font-weight="700" letter-spacing="1.2" fill="#FEC426">${escape(t.window)}</text>`,
    `<text x="${left.x + 4}" y="134" font-size="11.5" fill="#8B949E">${escape(t.windowNote)}</text>`,
    `<rect x="${right.x - 8}" y="92" width="${right.w + 16}" height="560" rx="12" fill="#58A6FF" fill-opacity="0.04" stroke="#30363D"/>`,
    `<text x="${right.x + 4}" y="116" font-size="12" font-weight="700" letter-spacing="1.2" fill="#58A6FF">${escape(t.disk)}</text>`,
    `<text x="${right.x + 4}" y="134" font-size="11.5" fill="#8B949E">${escape(t.diskNote)}</text>`,
  ];
  const card = (x, y, w, accent, [name, detail], mono) => [
    `<rect x="${x}" y="${y}" width="${w}" height="${rowH}" rx="9" fill="#0D1117" stroke="#30363D"/>`,
    `<rect x="${x}" y="${y}" width="4" height="${rowH}" rx="2" fill="${accent}"/>`,
    `<text x="${x + 18}" y="${y + 29}" font-size="14.5" font-weight="600" fill="#E6EDF3"${mono ? ' font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace"' : ""}>${escape(name)}</text>`,
    `<text x="${x + 18}" y="${y + 51}" font-size="12.5" fill="#8B949E">${escape(detail)}</text>`,
  ];
  parts.push(
    `<rect x="${left.x}" y="150" width="${left.w}" height="${rowH}" rx="9" fill="#FEC426" fill-opacity="0.12" stroke="#FEC426" stroke-opacity="0.5"/>`,
    `<text x="${left.x + 18}" y="179" font-size="14.5" font-weight="600" fill="#FEC426">${escape(t.pinned[0])}</text>`,
    `<text x="${left.x + 18}" y="201" font-size="12.5" fill="#C9D1D9">${escape(t.pinned[1])}</text>`,
  );
  t.active.forEach((item, index) => parts.push(...card(left.x, rowY(index), left.w, "#8B949E", item, false)));
  t.stores.forEach((item, index) => parts.push(...card(right.x, rowY(index), right.w, colors[index], item, index !== 1)));
  const from = left.x + left.w + 10, to = right.x - 10, middle = (from + to) / 2;
  t.stores.forEach((_, index) => {
    const y = rowY(index) + rowH / 2;
    parts.push(
      `<line x1="${from}" y1="${y - 9}" x2="${to}" y2="${y - 9}" stroke="#8B949E" stroke-width="1.5" marker-end="url(#to)"/>`,
      `<text x="${middle}" y="${y - 15}" font-size="11" fill="#C9D1D9" text-anchor="middle">${escape(t.out[index])}</text>`,
      `<line x1="${to}" y1="${y + 9}" x2="${from}" y2="${y + 9}" stroke="#FEC426" stroke-width="1.5" stroke-dasharray="4 3" marker-end="url(#back)"/>`,
      `<text x="${middle}" y="${y + 25}" font-size="11" fill="#FEC426" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace">${escape(t.back[index])}</text>`,
    );
  });
  parts.push(
    `<rect x="20" y="670" width="${width - 40}" height="58" rx="10" fill="#161B22" stroke="#30363D"/>`,
    `<text x="36" y="693" font-size="12.5" fill="#E6EDF3">${escape(t.footer)}</text>`,
    `<text x="36" y="714" font-size="12.5" fill="#F85149">${escape(t.vault)}</text>`,
    "</svg>",
  );
  return parts.join("\n") + "\n";
}

export const memoryDiagramPath = lang => join(root, "assets", "memory", `memory.${lang}.svg`);

function main() {
  const check = process.argv.includes("--check");
  const stale = [];
  for (const [lang, text] of Object.entries(MEMORY_TEXT)) {
    const path = memoryDiagramPath(lang), svg = renderMemoryDiagram(text);
    let current = "";
    try { current = readFileSync(path, "utf8"); } catch { }
    if (current === svg) continue;
    if (check) { stale.push(path); continue; }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, svg);
  }
  if (check && stale.length) { console.error(`memory diagram out of date: ${stale.join(", ")}`); process.exit(1); }
  console.log(check ? "memory diagrams up to date" : "memory diagrams written");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
