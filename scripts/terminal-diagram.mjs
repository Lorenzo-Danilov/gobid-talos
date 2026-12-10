import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { escape } from "./memory-diagram.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const W = 960, CHAR = 8.4, LINE = 22, PAD = 22, BAR = 36;
const MONO = "ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,'Liberation Mono',monospace";
const C = { bg: "#FFFFFF", frame: "#D0D7DE", bar: "#F6F8FA", fg: "#1F2328", muted: "#59636E", faint: "#818B98", input: "#F0F1F3",
  pick: "#D7E65C", ok: "#1A7F37", run: "#9A6700", accent: "#0969DA", add: "#1A7F37", del: "#CF222E", chip: "#24292F" };

export const TERMINAL_TEXT = {
  en: {
    commandsTitle: "Type / to see every command",
    commands: [["model", "Choose or set the model"], ["todo", "Task list: pending, running, completed and failed; Ctrl+G"], ["rewind", "Restore files and conversation from a checkpoint"],
      ["memory", "Show project memory; open opens the folder"], ["voult", "Project secret variables"], ["collab", "Assign parallel tasks to collaborators"],
      ["permissions", "Permission mode, bypass safe/risk and allow, ask, deny rules"], ["usage", "Session tokens, subscription limits and resets"]],
    sessionTitle: "A task, start to finish",
    prompt: "add a dark mode toggle to the settings page and test it",
    plan: "Plan · 3 tasks", tasks: ["Find the settings page and the theme store", "Add the toggle and remember the choice", "Test it in light and dark mode"],
    tests: "12 passed",
    answer: ["Added a Dark mode switch in Settings › Appearance. The choice is saved", "in the theme store and restored at startup; 12 tests pass."],
    activities: "Activities", manage: "Alt+B manage", shell: "1 shell",
  },
  it: {
    commandsTitle: "Scrivi / per vedere tutti i comandi",
    commands: [["model", "Scegli o imposta il modello"], ["todo", "Lista delle attività: da fare, in corso, completate e fallite · Ctrl+G"], ["rewind", "Ripristina file e conversazione da un checkpoint"],
      ["memory", "Mostra la memoria del progetto; open apre la cartella"], ["voult", "Variabili segrete del progetto"], ["collab", "Assegna attività a collaboratori in parallelo"],
      ["permissions", "Modalità dei permessi, bypass sicuro/rischio e regole allow, ask, deny"], ["usage", "Token della sessione, quote dell'abbonamento e reset"]],
    sessionTitle: "Un'attività, dall'inizio alla fine",
    prompt: "aggiungi alla pagina impostazioni un interruttore per il tema scuro e provalo",
    plan: "Piano · 3 attività", tasks: ["Trova la pagina impostazioni e lo store del tema", "Aggiungi l'interruttore e ricorda la scelta", "Prova in tema chiaro e scuro"],
    tests: "12 superati",
    answer: ["Ho aggiunto l'interruttore Tema scuro in Impostazioni › Aspetto. La scelta", "resta nello store del tema e torna all'avvio; 12 test superati."],
    activities: "Attività", manage: "Alt+B gestisci", shell: "1 shell",
  },
  es: {
    commandsTitle: "Escribe / para ver todos los comandos",
    commands: [["model", "Elige o establece el modelo"], ["todo", "Lista de tareas: pendientes, en curso, completadas y fallidas; Ctrl+G"], ["rewind", "Restaura archivos y conversación desde un checkpoint"],
      ["memory", "Muestra la memoria del proyecto; open abre la carpeta"], ["voult", "Variables secretas del proyecto"], ["collab", "Asigna tareas en paralelo a colaboradores"],
      ["permissions", "Modo de permisos, bypass safe/risk y reglas allow, ask, deny"], ["usage", "Tokens de la sesión, límites de la suscripción y reinicios"]],
    sessionTitle: "Una tarea, de principio a fin",
    prompt: "añade un interruptor de modo oscuro a la página de ajustes y pruébalo",
    plan: "Plan · 3 tareas", tasks: ["Encontrar la página de ajustes y el store del tema", "Añadir el interruptor y recordar la elección", "Probar en modo claro y oscuro"],
    tests: "12 superadas",
    answer: ["Añadí el interruptor Modo oscuro en Ajustes › Apariencia. La elección se", "guarda en el store del tema y vuelve al arrancar; 12 pruebas superadas."],
    activities: "Actividades", manage: "Alt+B gestionar", shell: "1 shell",
  },
  de: {
    commandsTitle: "Tippe / für alle Befehle",
    commands: [["model", "Modell wählen oder festlegen"], ["todo", "Aufgabenliste: offen, laufend, erledigt und fehlgeschlagen; Ctrl+G"], ["rewind", "Dateien und Unterhaltung aus einem Checkpoint wiederherstellen"],
      ["memory", "Projektspeicher zeigen; open öffnet den Ordner"], ["voult", "Geheime Variablen des Projekts"], ["collab", "Parallele Aufgaben an Mitarbeiter vergeben"],
      ["permissions", "Berechtigungsmodus, Bypass safe/risk und Regeln allow, ask, deny"], ["usage", "Sitzungs-Tokens, Abo-Limits und Resets"]],
    sessionTitle: "Eine Aufgabe, von Anfang bis Ende",
    prompt: "füge der Einstellungsseite einen Schalter für den Dunkelmodus hinzu und teste ihn",
    plan: "Plan · 3 Aufgaben", tasks: ["Einstellungsseite und Theme-Store finden", "Schalter hinzufügen und Auswahl speichern", "Im hellen und dunklen Modus testen"],
    tests: "12 bestanden",
    answer: ["Schalter Dunkelmodus unter Einstellungen › Darstellung hinzugefügt. Die Wahl", "liegt im Theme-Store und wird beim Start geladen; 12 Tests bestanden."],
    activities: "Aktivitäten", manage: "Alt+B verwalten", shell: "1 Shell",
  },
};

function t(x, y, value, { fill = C.fg, weight = 400, anchor = "start" } = {}) {
  return `<text x="${x}" y="${y}" fill="${fill}"${weight !== 400 ? ` font-weight="${weight}"` : ""}${anchor !== "start" ? ` text-anchor="${anchor}"` : ""} xml:space="preserve">${escape(value)}</text>`;
}

function spans(x, y, pieces) {
  return `<text x="${x}" y="${y}" xml:space="preserve">${pieces.map(([value, fill = C.fg, weight = 400]) => `<tspan fill="${fill}"${weight !== 400 ? ` font-weight="${weight}"` : ""}>${escape(value)}</tspan>`).join("")}</text>`;
}

function windowFrame(height, title) {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}" role="img" aria-label="${escape(title)}" font-family="${MONO}" font-size="14">`,
    `<rect x="0.5" y="0.5" width="${W - 1}" height="${height - 1}" rx="10" fill="${C.bg}" stroke="${C.frame}"/>`,
    `<path d="M1 ${BAR} V11 Q1 1 11 1 H${W - 11} Q${W - 1} 1 ${W - 1} 11 V${BAR} Z" fill="${C.bar}"/>`,
    `<line x1="0" y1="${BAR + 0.5}" x2="${W}" y2="${BAR + 0.5}" stroke="${C.frame}"/>`,
    ...["#FF5F57", "#FEBC2E", "#28C840"].map((fill, index) => `<circle cx="${20 + index * 18}" cy="${BAR / 2}" r="6" fill="${fill}"/>`),
    `<text x="${W / 2}" y="${BAR / 2 + 4}" text-anchor="middle" font-size="12.5" fill="${C.muted}" font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif">${escape(title)}</text>`,
  ];
}

function inputBox(parts, y, value) {
  parts.push(`<rect x="${PAD - 8}" y="${y}" width="${W - 2 * PAD + 16}" height="${LINE * 2 + 10}" fill="${C.input}"/>`,
    spans(PAD, y + LINE + 10, [["› ", C.fg, 700], [value]]),
    `<rect x="${PAD + (2 + value.length) * CHAR + 1}" y="${y + LINE - 5}" width="${CHAR}" height="19" fill="none" stroke="${C.fg}" stroke-width="1.4"/>`);
  return y + LINE * 2 + 10;
}

function footer(parts, y, left, right) {
  parts.push(t(PAD, y, left[0], { fill: C.fg }), t(W - PAD, y, right, { fill: C.fg, anchor: "end" }));
  if (left[1]) parts.push(left[1](y));
}

export function renderCommands(x) {
  const height = BAR + 16 + x.commands.length * LINE + 16 + LINE * 2 + 10 + 18 + LINE + 12;
  const parts = windowFrame(height, `talos — ~/my-project · ${x.commandsTitle}`);
  let y = BAR + 16;
  x.commands.forEach(([name, desc], index) => {
    if (index === 0) parts.push(`<rect x="${PAD - 8}" y="${y}" width="${W - 2 * PAD + 16}" height="${LINE}" fill="${C.pick}"/>`);
    const bold = index === 0 ? 700 : 400;
    parts.push(spans(PAD, y + 16, [[index === 0 ? "› " : "  ", C.fg, 700], [`/${name}`, C.fg, bold]]), t(PAD + 27 * CHAR, y + 16, desc.length > 70 ? desc.slice(0, 69) + "…" : desc, { weight: bold }));
    y += LINE;
  });
  y = inputBox(parts, y + 16, "/");
  footer(parts, y + 26, ["claude-opus-5-5 · medium"], "Ctx~ active 25.9k (3%) · model 1M · archive 23k");
  parts.push("</svg>");
  return parts.join("\n") + "\n";
}

export function renderSession(x) {
  let y = BAR + 30;
  const body = [];
  body.push(`<rect x="${PAD - 8}" y="${y - 18}" width="${W - 2 * PAD + 16}" height="${LINE + 6}" fill="${C.input}"/>`, spans(PAD, y, [["› ", C.fg, 700], [x.prompt]]));
  y += LINE * 2;
  body.push(spans(PAD, y, [["● ", C.accent, 700], [x.plan, C.fg, 700]]));
  const marks = [["✓", C.ok], ["●", C.run], ["○", C.faint]];
  x.tasks.forEach((task, index) => { y += LINE; body.push(spans(PAD + 2 * CHAR, y, [[`${marks[index][0]} `, marks[index][1], 700], [`T0${index + 1} `, C.muted], [task, index === 2 ? C.muted : C.fg]])); });
  y += LINE * 1.6;
  const tool = (name, arg, tail = []) => { body.push(spans(PAD, y, [["⏺ ", C.ok, 700], [name, C.fg, 700], [` ${arg}`, C.muted], ...tail])); y += LINE; };
  tool("read_file", "src/settings/page.tsx");
  tool("edit_file", "src/settings/page.tsx", [["  +18", C.add, 700], [" −2", C.del, 700]]);
  tool("edit_file", "src/theme/store.ts", [["  +9", C.add, 700], [" −1", C.del, 700]]);
  tool("bash", "npm test -- settings", [[`  ✓ ${x.tests}`, C.ok, 700]]);
  y += LINE * 0.6;
  for (const line of x.answer) { body.push(t(PAD, y, line)); y += LINE; }
  y += 10;
  y = (() => { const out = []; const end = inputBox(out, y, ""); body.push(...out); return end; })();
  y += 26;
  const left = `claude-opus-5-5 · medium · `;
  const chip = `[ ${x.activities} 2/3 ]`;
  body.push(spans(PAD, y, [[left], [chip, C.fg, 700], [" Ctrl+G", C.faint]]), t(W - PAD, y, "Ctx~ act 31.4k (3%) · arc 48k", { anchor: "end" }));
  y += LINE + 2;
  const shell = ` ${x.shell} `;
  body.push(`<rect x="${PAD}" y="${y - 15}" width="${shell.length * CHAR}" height="20" fill="${C.chip}"/>`, t(PAD, y, shell, { fill: "#FFFFFF" }), t(PAD + shell.length * CHAR, y, ` · ${x.manage}`, { fill: C.muted }));
  const height = y + 18;
  const frame = windowFrame(height, `talos — ~/my-project · ${x.sessionTitle}`);
  return [...frame, ...body, "</svg>"].join("\n") + "\n";
}

export const terminalDiagramPath = (name, lang) => join(root, "assets", "terminal", `${name}.${lang}.svg`);

export function terminalFiles() {
  return Object.entries(TERMINAL_TEXT).flatMap(([lang, x]) => [[terminalDiagramPath("session", lang), renderSession(x)], [terminalDiagramPath("commands", lang), renderCommands(x)]]);
}

function main() {
  const check = process.argv.includes("--check");
  const stale = [];
  for (const [path, svg] of terminalFiles()) {
    let current = "";
    try { current = readFileSync(path, "utf8"); } catch { }
    if (current === svg) continue;
    if (check) { stale.push(path); continue; }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, svg);
  }
  if (check && stale.length) { console.error(`terminal diagrams out of date: ${stale.join(", ")}`); process.exit(1); }
  console.log(check ? "terminal diagrams up to date" : "terminal diagrams written");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
