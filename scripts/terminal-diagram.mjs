import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { escape } from "./memory-diagram.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const W = 960, CHAR = 7.75, LINE = 22, PAD = 22, BAR = 36;
const MONO = "ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,'Liberation Mono',monospace";
const C = { bg: "#FFFFFF", frame: "#D0D7DE", bar: "#F6F8FA", fg: "#1F2328", muted: "#59636E", faint: "#818B98", input: "#F0F1F3",
  pick: "#D7E65C", ok: "#1A7F37", run: "#9A6700", accent: "#0969DA", add: "#1A7F37", del: "#CF222E", chip: "#24292F" };

export const TERMINAL_TEXT = {
  en: {
    commandsTitle: "Type / to see every command",
    commands: [["model", "Choose or set the model"], ["todo", "Task list: pending, running, completed and failed; Ctrl+G"], ["rewind", "Restore files and conversation from a checkpoint"],
      ["memory", "Show project memory; open opens the folder"], ["voult", "Project secret variables"], ["collab", "Assign parallel tasks to collaborators"],
      ["permissions", "Permission mode, bypass safe/risk and allow, ask, deny rules"], ["usage", "Session tokens, subscription limits and resets"]],
    vaultTitle: "A secret, without the agent ever seeing it",
    vPrompt: "deploy the app to staging",
    vSay: ["The deploy needs the staging API key, which is not in the vault yet:", "I open the private panel, type it there, not in the chat."],
    vTool: "Private secret",
    vPanel: "Vault · my-project · 2/2 · Protected value for STAGING_API_KEY",
    vHint: "Enter saves to vault · Esc cancel · the value is not sent to the agent",
    vSaved: "saved: STAGING_API_KEY · the agent receives only the name",
    vEnv: "vault: API_KEY ← STAGING_API_KEY",
    vDeployed: "deployed to staging",
    vAnswer: ["Deployed to staging. The key stays encrypted in the vault: commands get it as an", "environment variable and any echo is masked."],
    sessionTitle: "A task, start to finish",
    prompt: "add a dark mode toggle to the settings page and test it",
    mode: "Bypass permissions",
    refs: "3 references",
    details: "Show details",
    ops: "2 operations",
    verb: "modified",
    changes: "3 changes",
    completed: "completed",
    lines: "14 lines",
    say1: ["The theme already lives in a store: I add the switch to the settings page", "and save the choice there."],
    passed: "12 passed",
    answer: ["Added a Dark mode switch in Settings › Appearance. The choice is saved in the", "theme store and restored at startup; 12 tests pass."],
    ask: "Ask Talos to do anything",
    usage: "Your usage left: 5h 91% left · 7d 50% left",
    queue: "Tab to queue message · Ctrl+Enter to send now",
    tokens: "tokens",
  },
  it: {
    commandsTitle: "Scrivi / per vedere tutti i comandi",
    commands: [["model", "Scegli o imposta il modello"], ["todo", "Lista delle attività: da fare, in corso, completate e fallite · Ctrl+G"], ["rewind", "Ripristina file e conversazione da un checkpoint"],
      ["memory", "Mostra la memoria del progetto; open apre la cartella"], ["voult", "Variabili segrete del progetto"], ["collab", "Assegna attività a collaboratori in parallelo"],
      ["permissions", "Modalità dei permessi, bypass sicuro/rischio e regole allow, ask, deny"], ["usage", "Token della sessione, quote dell'abbonamento e reset"]],
    vaultTitle: "Un segreto, senza che l'agente lo veda mai",
    vPrompt: "pubblica l'app su staging",
    vSay: ["Il deploy richiede la API key di staging, che nel vault non c'è ancora:", "apro il pannello privato, la scrivi lì e non in chat."],
    vTool: "Segreto privato",
    vPanel: "Vault · my-project · 2/2 · Valore protetto di STAGING_API_KEY",
    vHint: "Invio salva nel vault · Esc annulla · il valore non viene inviato all’agente",
    vSaved: "salvato: STAGING_API_KEY · l'agente riceve solo il nome",
    vEnv: "vault: API_KEY ← STAGING_API_KEY",
    vDeployed: "pubblicata su staging",
    vAnswer: ["Pubblicata su staging. La chiave resta cifrata nel vault: i comandi la ricevono come", "variabile d'ambiente e ogni eco viene mascherato."],
    sessionTitle: "Un'attività, dall'inizio alla fine",
    prompt: "aggiungi alla pagina impostazioni un interruttore per il tema scuro e provalo",
    mode: "Bypass permessi",
    refs: "3 riferimenti",
    details: "Mostra dettagli",
    ops: "2 operazioni",
    verb: "modificato",
    changes: "3 modifiche",
    completed: "completata",
    lines: "14 righe",
    say1: ["Il tema sta già in uno store: aggiungo l'interruttore alla pagina", "impostazioni e salvo lì la scelta."],
    passed: "12 superati",
    answer: ["Ho aggiunto l'interruttore Tema scuro in Impostazioni › Aspetto. La scelta resta", "nello store del tema e torna all'avvio; 12 test superati."],
    ask: "Chiedi a Talos di fare qualcosa",
    usage: "Quota rimasta: 5h 91% · 7d 50%",
    queue: "Tab mette in coda · Ctrl+Enter invia subito",
    tokens: "token",
  },
  es: {
    commandsTitle: "Escribe / para ver todos los comandos",
    commands: [["model", "Elige o establece el modelo"], ["todo", "Lista de tareas: pendientes, en curso, completadas y fallidas; Ctrl+G"], ["rewind", "Restaura archivos y conversación desde un checkpoint"],
      ["memory", "Muestra la memoria del proyecto; open abre la carpeta"], ["voult", "Variables secretas del proyecto"], ["collab", "Asigna tareas en paralelo a colaboradores"],
      ["permissions", "Modo de permisos, bypass safe/risk y reglas allow, ask, deny"], ["usage", "Tokens de la sesión, límites de la suscripción y reinicios"]],
    vaultTitle: "Un secreto, sin que el agente lo vea nunca",
    vPrompt: "publica la app en staging",
    vSay: ["El deploy necesita la API key de staging, que aún no está en el vault:", "abro el panel privado, la escribes ahí y no en el chat."],
    vTool: "Secreto privado",
    vPanel: "Vault · my-project · 2/2 · Valor protegido de STAGING_API_KEY",
    vHint: "Enter guarda en el vault · Esc cancela · el valor no se envía al agente",
    vSaved: "guardado: STAGING_API_KEY · el agente recibe solo el nombre",
    vEnv: "vault: API_KEY ← STAGING_API_KEY",
    vDeployed: "publicada en staging",
    vAnswer: ["Publicada en staging. La clave sigue cifrada en el vault: los comandos la reciben como", "variable de entorno y cualquier eco se enmascara."],
    sessionTitle: "Una tarea, de principio a fin",
    prompt: "añade un interruptor de modo oscuro a la página de ajustes y pruébalo",
    mode: "Omitir permisos",
    refs: "3 referencias",
    details: "Mostrar detalles",
    ops: "2 operaciones",
    verb: "modificado",
    changes: "3 cambios",
    completed: "completado",
    lines: "14 líneas",
    say1: ["El tema ya vive en un store: añado el interruptor a la página de ajustes", "y guardo allí la elección."],
    passed: "12 superadas",
    answer: ["Añadí el interruptor Modo oscuro en Ajustes › Apariencia. La elección se guarda", "en el store del tema y vuelve al arrancar; 12 pruebas superadas."],
    ask: "Pide a Talos que haga algo",
    usage: "Tu uso restante: 5h 91% · 7d 50%",
    queue: "Tab para poner en cola · Ctrl+Enter para enviar ahora",
    tokens: "tokens",
  },
  de: {
    commandsTitle: "Tippe / für alle Befehle",
    commands: [["model", "Modell wählen oder festlegen"], ["todo", "Aufgabenliste: offen, laufend, erledigt und fehlgeschlagen; Ctrl+G"], ["rewind", "Dateien und Unterhaltung aus einem Checkpoint wiederherstellen"],
      ["memory", "Projektspeicher zeigen; open öffnet den Ordner"], ["voult", "Geheime Variablen des Projekts"], ["collab", "Parallele Aufgaben an Mitarbeiter vergeben"],
      ["permissions", "Berechtigungsmodus, Bypass safe/risk und Regeln allow, ask, deny"], ["usage", "Sitzungs-Tokens, Abo-Limits und Resets"]],
    vaultTitle: "Ein Geheimnis, ohne dass der Agent es je sieht",
    vPrompt: "veröffentliche die App auf Staging",
    vSay: ["Der Deploy braucht den Staging-API-Key, der noch nicht im Vault ist:", "ich öffne das private Feld, du tippst ihn dort, nicht im Chat."],
    vTool: "Privates Geheimnis",
    vPanel: "Vault · my-project · 2/2 · Geschützter Wert für STAGING_API_KEY",
    vHint: "Enter speichert im Vault · Esc abbrechen · der Wert wird nicht an den Agenten gesendet",
    vSaved: "gespeichert: STAGING_API_KEY · der Agent erhält nur den Namen",
    vEnv: "vault: API_KEY ← STAGING_API_KEY",
    vDeployed: "auf Staging veröffentlicht",
    vAnswer: ["Auf Staging veröffentlicht. Der Key bleibt verschlüsselt im Vault: Befehle erhalten ihn", "als Umgebungsvariable, und jedes Echo wird maskiert."],
    sessionTitle: "Eine Aufgabe, von Anfang bis Ende",
    prompt: "füge der Einstellungsseite einen Schalter für den Dunkelmodus hinzu und teste ihn",
    mode: "Berechtigungen umgehen",
    refs: "3 Verweise",
    details: "Details anzeigen",
    ops: "2 Vorgänge",
    verb: "geändert",
    changes: "3 Änderungen",
    completed: "fertig",
    lines: "14 Zeilen",
    say1: ["Das Theme liegt schon in einem Store: ich füge den Schalter in die", "Einstellungsseite ein und speichere die Wahl dort."],
    passed: "12 bestanden",
    answer: ["Schalter Dunkelmodus unter Einstellungen › Darstellung hinzugefügt. Die Wahl", "liegt im Theme-Store und wird beim Start geladen; 12 Tests bestanden."],
    ask: "Sag Talos, was es tun soll",
    usage: "Verbleibend: 5h 91% · 7d 50%",
    queue: "Tab zum Einreihen · Ctrl+Enter zum sofortigen Senden",
    tokens: "Tokens",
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
  const body = [], top = BAR + 16, rows = x.commands.length;
  const pick = `<rect x="${PAD - 8}" y="${top}" width="${W - 2 * PAD + 16}" height="${LINE}" style="fill:var(--pick)"/>` + t(PAD, top + 16, "\u203a", { weight: 700 });
  const hops = Array.from({ length: rows }, (_, i) => { const at = 16 + i * 10; return `${at}%,${Math.min(at + 9.6, 96)}%{transform:translateY(${i * LINE}px)}`; }).join("");
  const keys = `@keyframes pick{0%,16%{transform:translateY(0)}${hops}100%{transform:translateY(0)}}.pick{animation:pick ${CYCLE_COMMANDS}s linear infinite}`;
  body.push(`<g class="a-menu">`, `<g class="pick">${pick}</g>`);
  x.commands.forEach(([name, desc], index) => {
    const y = top + index * LINE;
    body.push(t(PAD + 2 * CHAR, y + 16, `/${name}`, { weight: 700 }), t(PAD + 18 * CHAR, y + 16, desc.length > 70 ? desc.slice(0, 69) + "\u2026" : desc));
  });
  body.push("</g>");
  let y = top + rows * LINE + 16;
  body.push(`<rect x="${PAD + 8}" y="${y - 6}" width="${W - 2 * PAD - 16}" height="${LINE * 2 + 6}" fill="${C.input}"/>`);
  y += LINE + 2;
  body.push(t(PAD + 6, y, "\u203a", { weight: 700 }), t(PAD + 3 * CHAR + 6, y, "/"),
    `<rect class="blink" x="${PAD + 4 * CHAR + 6}" y="${y - 15}" width="${CHAR}" height="19" fill="none" stroke="${C.fg}" stroke-width="1.4"/>`);
  y += LINE + 14;
  body.push(t(PAD + 2 * CHAR, y, "claude-opus-5-5 \u00b7 medium"),
    spans(W - PAD - 1, y, [["Ctx~ "], ["active 25.9k (3%)", C.ok], [" \u00b7 model 1M \u00b7 archive 23k"]]).replace("<text ", '<text text-anchor="end" '));
  const height = y + 16;
  const open = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height - BAR}" viewBox="0 ${BAR} ${W} ${height - BAR}" role="img" aria-label="${escape(x.commandsTitle)}" font-family="${MONO}" font-size="14">`;
  const style = `<style>${appear("a-menu", 8, CYCLE_COMMANDS)}${keys}${BLINK}${CALM}</style>`;
  return [open, THEME_STYLE, style, ...body.map(themed), "</svg>"].join("\n") + "\n";
}

const CYCLE_SESSION = 16, CYCLE_COMMANDS = 10;
const BLINK = "@keyframes blink{0%,49%{opacity:1}50%,100%{opacity:0}}.blink{animation:blink 1.1s step-end infinite}";
const CALM = "@media (prefers-reduced-motion:reduce){*{animation:none!important}}";
export function appear(name, start, cycle, end = 96) {
  return `@keyframes ${name}{0%,${(start - 0.5).toFixed(1)}%{opacity:0}${start}%,${end}%{opacity:1}100%{opacity:0}}.${name}{animation:${name} ${cycle}s linear infinite}`;
}

const THEME = { "#1F2328": "fg", "#59636E": "muted", "#818B98": "faint", "#F0F1F3": "input", "#F6F8FA": "bar", "#1A7F37": "ok", "#9A6700": "run", "#CF222E": "del", "#24292F": "chip", "#FFFFFF": "chipfg", "#57606A": "pill", "#BC4C00": "spin" };
const THEME_STYLE = ["<style>",
  "svg{--pick:#D7E65C;--fg:#1F2328;--muted:#59636E;--faint:#818B98;--input:#F0F1F3;--bar:#F6F8FA;--ok:#1A7F37;--run:#9A6700;--del:#CF222E;--chip:#24292F;--chipfg:#FFFFFF;--pill:#57606A;--spin:#BC4C00;--logo:#8C959F;--gold:#BF8700}",
  "@media (prefers-color-scheme:dark){svg{--pick:#4B5A14;--fg:#E6EDF3;--muted:#9198A1;--faint:#6E7681;--input:#262C36;--bar:#161B22;--ok:#3FB950;--run:#D29922;--del:#F85149;--chip:#E6EDF3;--chipfg:#0D1117;--pill:#3D444D;--spin:#F0883E;--logo:#6E7681;--gold:#FEC426}}",
  "</style>"].join("\n");
const themed = svg => svg.replace(/(fill|stroke)="(#[0-9A-F]{6})"/g, (match, attr, hex) => THEME[hex] ? `style="${attr}:var(--${THEME[hex]})"` : match);

export function renderSession(x) {
  const body = [];
  const col = n => PAD + n * CHAR;
  const chip = (n, y, value, { bg = C.chip, fg = "#FFFFFF" } = {}) => { body.push(`<rect x="${col(n) - 1}" y="${y - 15}" width="${value.length * CHAR + 2}" height="20" fill="${bg}"/>`, t(col(n), y, value, { fill: fg })); return n + value.length; };
  const details = (n, y) => chip(n, y, `[ + ${x.details} ]`, { bg: "#57606A", fg: "#F6F8FA" });
  let y = BAR + 26;
  body.push(t(col(2), y, `GOBIDGROUP TALOS \u00b7 my-project`, { fill: C.muted }), t(W - PAD, y, x.mode, { fill: C.del, anchor: "end" }));
  y += LINE + 4;
  const typed = x.prompt.length * CHAR + 4;
  body.push(`<rect x="${PAD - 2}" y="${y - 15}" width="${W - 2 * PAD + 4}" height="21" fill="${C.chip}"/>`, t(col(0), y, `\u203a ${x.prompt}`, { fill: "#FFFFFF" }),
    `<rect class="type" x="${col(2) + typed}" y="${y - 15}" width="${typed}" height="21" fill="${C.chip}"/>`);
  const typing = `@keyframes type{0%{transform:translateX(-${typed}px)}14%,100%{transform:translateX(0)}}.type{animation:type ${CYCLE_SESSION}s steps(${x.prompt.length}) infinite}`;
  y += LINE;
  body.push(`<g class="a1">`, t(col(2), y, `\u2514 ${x.refs} `, { fill: C.muted }));
  details(4 + x.refs.length + 1, y);
  body.push("</g>");
  y += LINE * 2;
  body.push(`<g class="a2">`, t(col(0), y, `\u2022 ${x.ops}`));
  const bash = (cmd, extra) => { y += LINE; body.push(spans(col(0), y, [["\u25cf  ", C.ok, 700], ["Bash", C.fg, 700], [`  ${cmd}`, C.muted]])); if (extra) details(9 + cmd.length + 1, y); };
  bash("rg -n 'theme' src/settings src/theme", false);
  body.push("</g>", `<g class="a3">`);
  bash("sed -n 1,60p src/theme/store.ts", true);
  body.push("</g>", `<g class="a4">`);
  y += LINE * 2;
  for (const line of x.say1) { body.push(t(col(0), y, line)); y += LINE; }
  body.push("</g>");
  let step = 5;
  const update = (file, note) => {
    body.push(`<g class="a${step++}">`);
    y += LINE;
    body.push(spans(col(1), y, [["\u25b8 ", C.run, 700], ["Update ", C.fg, 700]]));
    chip(10, y, file);
    y += LINE;
    body.push(t(col(1), y, `\u2514 ${x.verb}: ${file}${note ? ` (${note})` : ""}`, { fill: C.muted }), "</g>");
    y += LINE;
  };
  update("src/settings/page.tsx", x.changes);
  update("src/theme/store.ts", "");
  y += LINE;
  body.push(`<g class="a7">`, spans(col(1), y, [["\u25cf  ", C.ok, 700], ["Bash", C.fg, 700], [`  shell12 \u00b7 ${x.completed} \u00b7 ${x.lines}  \u00b7  npm test -- settings`, C.muted]]));
  y += LINE;
  body.push("</g>", `<g class="a8">`, `<rect x="${col(1)}" y="${y - 15}" width="3" height="20" fill="${C.muted}"/>`, spans(col(3), y, [[`\u2713 ${x.passed} `, C.ok, 700]]));
  details(3 + x.passed.length + 3, y);
  body.push("</g>", `<g class="a9">`);
  y += LINE * 2;
  for (const line of x.answer) { body.push(t(col(0), y, line)); y += LINE; }
  body.push("</g>");
  y += 8;
  body.push(`<g class="spin">`, `<rect x="${PAD - 2}" y="${y - 15}" width="${W - 2 * PAD + 4}" height="21" fill="${C.bar}"/>`,
    `<text class="star" x="${col(1)}" y="${y}" fill="#BC4C00" font-weight="700">\u2733</text>`, t(col(3), y, "Surfing abstractions\u2026", { fill: C.muted }),
    t(W - PAD - 4, y, `\u00b7 1m 12s \u00b7 9.4k ${x.tokens}`, { fill: C.muted, anchor: "end" }), "</g>");
  y += LINE + 16;
  body.push(`<rect x="${PAD + 8}" y="${y - 6}" width="${W - 2 * PAD - 16}" height="${LINE * 2 + 6}" fill="${C.input}"/>`);
  y += LINE + 2;
  body.push(`<rect class="blink" x="${col(2) + 6}" y="${y - 15}" width="${CHAR}" height="19" fill="none" stroke="${C.fg}" stroke-width="1.4"/>`,
    t(col(0) + 6, y, "\u203a", { weight: 700 }), t(col(3) + 6, y, `${x.ask} \u00b7 ${x.usage}`, { fill: C.muted }));
  y += LINE + 14;
  body.push(t(col(2), y, "claude-opus-5-5 \u00b7 medium"),
    spans(W - PAD - 1, y, [["Ctx~ "], ["active 31.4k (3%)", C.ok], [" \u00b7 model 1M \u00b7 archive 48k"]]).replace("<text ", '<text text-anchor="end" '));
  y += LINE;
  body.push(t(col(2), y, x.queue, { fill: C.muted }));
  const height = y + 16;
  const open = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height - BAR}" viewBox="0 ${BAR} ${W} ${height - BAR}" role="img" aria-label="${escape(x.sessionTitle)}" font-family="${MONO}" font-size="14">`;
  const steps = [16, 20, 25, 31, 39, 47, 55, 61, 69].map((at, index) => appear(`a${index + 1}`, at, CYCLE_SESSION)).join("");
  const spin = `@keyframes spin{0%,15.5%{opacity:0}16%,68%{opacity:1}68.5%,100%{opacity:0}}.spin{animation:spin ${CYCLE_SESSION}s linear infinite}@keyframes star{0%,100%{opacity:1}50%{opacity:.25}}.star{animation:star .9s ease-in-out infinite}`;
  const style = `<style>${typing}${steps}${spin}${BLINK}${CALM}</style>`;
  return [open, THEME_STYLE, style, ...body.map(themed), "</svg>"].join("\n") + "\n";
}

export function renderVault(x) {
  const body = [];
  const col = n => PAD + n * CHAR;
  let y = BAR + 26;
  body.push(t(col(2), y, "GOBIDGROUP TALOS \u00b7 my-project", { fill: C.muted }), t(W - PAD, y, x.mode, { fill: C.del, anchor: "end" }));
  y += LINE + 4;
  const typed = x.vPrompt.length * CHAR + 4;
  body.push(`<rect x="${PAD - 2}" y="${y - 15}" width="${W - 2 * PAD + 4}" height="21" fill="${C.chip}"/>`, t(col(0), y, `\u203a ${x.vPrompt}`, { fill: "#FFFFFF" }),
    `<rect class="type" x="${col(2) + typed}" y="${y - 15}" width="${typed}" height="21" fill="${C.chip}"/>`);
  y += LINE * 2;
  body.push(`<g class="a1">`);
  for (const line of x.vSay) { body.push(t(col(0), y, line)); y += LINE; }
  y += 6;
  body.push(spans(col(0), y, [["\u25cf  ", C.ok, 700], [x.vTool, C.fg, 700], ["  STAGING_API_KEY", C.muted]]), "</g>");
  y += LINE + 10;
  const panelTop = y - 16, panelH = LINE * 4 + 8;
  body.push(`<g class="panel">`, `<rect x="${PAD + 8}" y="${panelTop}" width="${W - 2 * PAD - 16}" height="${panelH}" fill="${C.input}"/>`,
    `<rect x="${PAD + 8}" y="${panelTop}" width="3" height="${panelH}" fill="#9A6700"/>`,
    t(col(2), y + 2, x.vPanel, { weight: 700 }));
  y += LINE + 8;
  const dots = "\u2022".repeat(28);
  body.push(t(col(2), y, "\u203a", { weight: 700 }), t(col(4), y, dots),
    `<rect class="mask" x="${col(4)}" y="${y - 15}" width="${dots.length * CHAR + 2}" height="21" fill="${C.input}"/>`,
    `<g class="mask"><rect class="blink" x="${col(4) + 2}" y="${y - 15}" width="${CHAR}" height="19" fill="none" stroke="${C.fg}" stroke-width="1.4"/></g>`);
  y += LINE + 4;
  body.push(t(col(2), y, x.vHint, { fill: C.muted }), "</g>");
  y += LINE * 2 - 2;
  body.push(`<g class="a3">`, t(col(1), y, `\u2514 ${x.vSaved}`, { fill: C.ok }), "</g>");
  y += LINE * 2;
  body.push(`<g class="a4">`, spans(col(0), y, [["\u25cf  ", C.ok, 700], ["Bash", C.fg, 700], ["  ./deploy.sh staging", C.muted]]));
  y += LINE;
  body.push(t(col(3), y, `\u2514 ${x.vEnv}`, { fill: "#9A6700" }), "</g>");
  y += LINE;
  body.push(`<g class="a5">`, `<rect x="${col(3)}" y="${y - 15}" width="3" height="${LINE * 2}" fill="${C.muted}"/>`,
    spans(col(5), y, [["Authorization: Bearer ", C.muted], ["<vault:redacted>", C.del, 700]]));
  y += LINE;
  body.push(spans(col(5), y, [[`\u2713 ${x.vDeployed}`, C.ok, 700]]), "</g>");
  y += LINE * 2;
  body.push(`<g class="a6">`);
  for (const line of x.vAnswer) { body.push(t(col(0), y, line)); y += LINE; }
  body.push("</g>");
  y += 8;
  body.push(`<rect x="${PAD + 8}" y="${y - 6}" width="${W - 2 * PAD - 16}" height="${LINE * 2 + 6}" fill="${C.input}"/>`);
  y += LINE + 2;
  body.push(t(col(0) + 6, y, "\u203a", { weight: 700 }), t(col(3) + 6, y, `${x.ask} \u00b7 ${x.usage}`, { fill: C.muted }));
  y += LINE + 14;
  body.push(t(col(2), y, "claude-opus-5-5 \u00b7 medium"),
    spans(W - PAD - 1, y, [["Ctx~ "], ["active 22.7k (2%)", C.ok], [" \u00b7 model 1M \u00b7 archive 12k"]]).replace("<text ", '<text text-anchor="end" '));
  const height = y + 16;
  const open = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height - BAR}" viewBox="0 ${BAR} ${W} ${height - BAR}" role="img" aria-label="${escape(x.vaultTitle)}" font-family="${MONO}" font-size="14">`;
  const c = CYCLE_SESSION;
  const typing = `@keyframes type{0%{transform:translateX(-${typed}px)}10%,100%{transform:translateX(0)}}.type{animation:type ${c}s steps(${x.vPrompt.length}) infinite}`;
  const panel = `@keyframes panel{0%,21.5%{opacity:0}22%,96%{opacity:1}100%{opacity:0}}.panel{animation:panel ${c}s linear infinite}`;
  const mask = `@keyframes mask{0%,26%{transform:translateX(0)}44%,100%{transform:translateX(${dots.length * CHAR + 2}px)}}.mask{animation:mask ${c}s steps(${dots.length}) infinite}`;
  const steps = [[1, 12], [3, 48], [4, 56], [5, 64], [6, 72]].map(([n, at]) => appear(`a${n}`, at, c)).join("");
  const style = `<style>${typing}${panel}${mask}${steps}${BLINK}${CALM}</style>`;
  return [open, THEME_STYLE, style, ...body.map(themed), "</svg>"].join("\n") + "\n";
}

export const HOME_LOGO = ["   ...                        ...", "   #####                    #####", "   ######..              ..######", "   ## +####..          ..####+ ##", "   ##  ######...    ...######  ##", "   ##   ########    ########   ##", "   ###. .#######....#######. .###", "    ############################", "    ############################", "  ################################", " .########++############+ .########", "###########...########...###########", "  .############++++++############.", " ##############      ##############", " ++++  #######        #######  ++++", "       ++#####        #####++", "         ##### ###### #####", "           ### +####+ ###", "           +###......###+", "              #######+", "               ++++++"];

export function renderHome(x) {
  const body = [];
  const col = n => PAD + n * CHAR;
  let y = BAR + 26;
  body.push(t(col(2), y, "GOBIDGROUP TALOS \u00b7 my-project", { fill: C.muted }), t(W - PAD, y, x.mode, { fill: C.del, anchor: "end" }));
  const size = 15, cell = 9.05, row = 18;
  const logoW = Math.max(...HOME_LOGO.map(line => line.length)) * cell, left = (W - logoW) / 2;
  const top = y + 46, bottom = top + HOME_LOGO.length * row;
  body.push(`<defs><linearGradient id="sweep" gradientUnits="userSpaceOnUse" x1="${left - 160}" y1="${top}" x2="${left}" y2="${top + 110}">`,
    `<stop offset="0" style="stop-color:var(--logo)"/><stop offset="0.42" style="stop-color:var(--logo)"/><stop offset="0.5" style="stop-color:var(--gold)"/><stop offset="0.58" style="stop-color:var(--logo)"/><stop offset="1" style="stop-color:var(--logo)"/>`,
    `<animateTransform attributeName="gradientTransform" type="translate" values="-80 0;${logoW + 240} 0" dur="4.5s" repeatCount="indefinite"/></linearGradient></defs>`,
    `<g font-size="${size}" fill="url(#sweep)">`);
  HOME_LOGO.forEach((line, index) => body.push(`<text x="${left}" y="${top + index * row}" textLength="${(line.length * cell).toFixed(1)}" xml:space="preserve">${escape(line)}</text>`));
  body.push("</g>");
  y = bottom + 30;
  body.push(t(W / 2, y, "GOBIDGROUP TALOS", { anchor: "middle" }));
  y += LINE;
  body.push(t(W / 2, y, "/model  \u00b7  /resume  \u00b7  /help", { fill: C.muted, anchor: "middle" }));
  y += LINE * 2 + 6;
  body.push(`<rect x="${PAD + 8}" y="${y - 6}" width="${W - 2 * PAD - 16}" height="${LINE * 2 + 6}" fill="${C.input}"/>`);
  y += LINE + 2;
  body.push(`<rect x="${col(2) + 6}" y="${y - 15}" width="${CHAR}" height="19" fill="none" stroke="${C.fg}" stroke-width="1.4"><animate attributeName="opacity" values="1;1;0;0" dur="1.1s" repeatCount="indefinite"/></rect>`,
    t(col(0) + 6, y, "\u203a", { weight: 700 }), t(col(3) + 6, y, `${x.ask} \u00b7 ${x.usage}`, { fill: C.muted }));
  y += LINE + 14;
  body.push(t(col(2), y, "claude-opus-5-5 \u00b7 medium \u00b7 ~/my-project"),
    spans(W - PAD - 1, y, [["Ctx~ "], ["active 18.2k (2%)", C.ok], [" \u00b7 model 1M \u00b7 archive 0"]]).replace("<text ", '<text text-anchor="end" '));
  y += LINE;
  body.push(t(col(2), y, x.queue, { fill: C.muted }));
  const height = y + 16;
  const open = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height - BAR}" viewBox="0 ${BAR} ${W} ${height - BAR}" role="img" aria-label="GobidGroup Talos" font-family="${MONO}" font-size="14">`;
  return [open, THEME_STYLE, ...body.map(themed), "</svg>"].join("\n") + "\n";
}

export const terminalDiagramPath = (name, lang) => join(root, "assets", "terminal", `${name}.${lang}.svg`);

export function terminalFiles() {
  return Object.entries(TERMINAL_TEXT).flatMap(([lang, x]) => [[terminalDiagramPath("home", lang), renderHome(x)], [terminalDiagramPath("session", lang), renderSession(x)], [terminalDiagramPath("vault", lang), renderVault(x)], [terminalDiagramPath("commands", lang), renderCommands(x)]]);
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
