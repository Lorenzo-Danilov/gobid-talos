import { hookEnvironmentFile } from "../hooks/environment.js";
import { terminalLimit, terminalManager, type InteractiveTerminal } from "../core/interactive-terminal.js";
import { findPtyTools, ptyLaunch, ptyUnavailableMessage } from "../core/pty-launch.js";
import { capMemory, commandMemoryMb } from "./memory-cap.js";
import { prepareSandboxProcess } from "../core/sandbox-network.js";
import { withoutSecretVariables } from "../core/secrets.js";
import { KEY_NAMES, keyStep, planInput, textSteps, type TerminalStep } from "../core/terminal-keys.js";
import { quoteForShell } from "../core/text.js";
import type { Tool, ToolContext, ToolHandlerOutput } from "../core/types.js";
import { keepEnds } from "./head-tail.js";
import { missingParamError } from "./normalize-input.js";
import { requestProtectedReads } from "./sandbox-read-request.js";
import { shellCwd, shellKindOf, startIn } from "./shell-cwd.js";
import { resolveShell } from "./shell-launch.js";
import { authorizeShellText } from "./terminal-permission.js";
import { toolFailure } from "./tool-result.js";

const MAX_OUTPUT = 30_000;
const MAX_TEXT = 8_000;
const MAX_KEYS = 50;
const MAX_HISTORY = 500;
const ID_SCHEMA = { type: "string", description: "ID del terminale, per esempio shell1" };
const WAIT_SCHEMA = { type: "integer", minimum: 0, maximum: 30_000, description: "Attesa massima in millisecondi: torna prima se lo schermo si ferma" };

function whole(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
}

function shown(terminal: InteractiveTerminal, historyLines = 0): string {
  const view = terminal.view(), state = view.status === "running" ? "in corso" : `chiuso${view.exitCode === undefined ? "" : `, uscita ${view.exitCode}`}`;
  const head = `${view.id} [${state}] ${view.command.slice(0, 200)}\n${view.columns}x${view.rows}, cursore alla riga ${view.cursor.row}, colonna ${view.cursor.column}${view.fullScreen ? ", programma a schermo intero" : ""}`;
  const past = historyLines ? terminal.history(historyLines) : [];
  const body = [...past.length ? ["--- righe precedenti ---", ...past, "--- schermo ---"] : [], ...view.lines].join("\n");
  return head + "\n\n" + (keepEnds(body, MAX_OUTPUT) || "(schermo vuoto)");
}

function find(input: Record<string, unknown>, ctx: ToolContext): InteractiveTerminal | ToolHandlerOutput {
  const id = typeof input["id"] === "string" ? input["id"].trim() : "", terminal = terminalManager.get(id, ctx.sessionId);
  if (!terminal) return toolFailure(`terminale non trovato in questa conversazione: ${id || "(manca id)"}`);
  return terminal.heldByPerson ? toolFailure("il terminale e' in mano alla persona: aspetta che lo restituisca") : terminal;
}

const isTerminal = (value: InteractiveTerminal | ToolHandlerOutput): value is InteractiveTerminal => "view" in value;

export const terminalOpenTool: Tool = {
  name: "terminal_open",
  description: "Avvia un programma interattivo in un vero terminale (shell, REPL, editor, menu, accessi guidati) e ne mostra lo schermo. "
    + "Per i comandi che non chiedono nulla usa bash. Prosegui con terminal_write e terminal_read, passa la tastiera alla persona con terminal_handover "
    + "per password e codici, e alla fine usa terminal_close. Permessi e sandbox sono quelli di bash. Le variabili che contengono segreti non vengono passate al programma.",
  schema: { type: "object", properties: {
    command: { type: "string", description: "Programma da avviare, per esempio bash oppure python3" },
    description: { type: "string", description: "Titolo breve, massimo 200 caratteri" },
    columns: { type: "integer", minimum: 20, maximum: 300, default: 120 },
    rows: { type: "integer", minimum: 5, maximum: 100, default: 32 },
    wait_ms: WAIT_SCHEMA,
  }, required: ["command"] },
  handler: async (input, ctx) => {
    ctx.signal.throwIfAborted();
    const command = String(input["command"] ?? "").trim();
    if (!command) return toolFailure(missingParamError("command", input, '{"command":"bash"}'));
    const env = ctx.env ?? process.env, tools = findPtyTools(env), size = { columns: whole(input["columns"], 120, 20, 300), rows: whole(input["rows"], 32, 5, 100) };
    if (!ptyLaunch(tools, [], size.columns, size.rows)) return toolFailure(ptyUnavailableMessage());
    const limit = terminalLimit(env), full = (): boolean => terminalManager.running() >= limit;
    const tooMany = `ci sono gia' ${limit} terminali aperti: chiudine uno con terminal_close`;
    if (full()) return toolFailure(tooMany);
    const cwd = shellCwd(ctx.sessionId, ctx.cwd), kind = shellKindOf(resolveShell("").shell);
    const refusal = await authorizeShellText({ commands: [command], detail: command, cwd, kind }, ctx);
    if (refusal) return toolFailure(refusal);
    const grantReadPaths = await requestProtectedReads(command, cwd, ctx);
    if (!grantReadPaths) return toolFailure("lettura dei percorsi protetti non autorizzata: il terminale non e' partito");
    const files = [hookEnvironmentFile(env, ctx.sessionId), hookEnvironmentFile(env, ctx.sessionId, false, "cwd")].filter((file): file is string => Boolean(file));
    const { shell, args } = resolveShell(files.map(file => `. ${quoteForShell(file)};\n`).join("") + startIn(kind, command, cwd === ctx.cwd ? undefined : cwd));
    const launch = ptyLaunch(tools, [shell, ...args], size.columns, size.rows)!;
    const sandbox = await prepareSandboxProcess(launch.command, launch.args, ctx, { grantReadPaths, ...(files.length ? { readOnlyPaths: files } : {}) });
    if (full() || ctx.signal.aborted) { sandbox.cleanup(); ctx.signal.throwIfAborted(); return toolFailure(tooMany); }
    const { COLUMNS: _columns, LINES: _lines, ...clean } = withoutSecretVariables(sandbox.env);
    const launched = await capMemory(sandbox.command, sandbox.args, { mb: commandMemoryMb(env), env: clean, sessionId: ctx.sessionId });
    if (ctx.signal.aborted) { sandbox.cleanup(); ctx.signal.throwIfAborted(); }
    terminalManager.prune();
    const terminal = terminalManager.start({ command, cwd: ctx.cwd, ...size, backend: launch.backend,
      ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}), ...(typeof input["description"] === "string" ? { description: input["description"].trim() } : {}),
      process: { ...sandbox, command: launched.command, args: [...launched.args], env: { ...clean, TERM: "xterm-256color", HISTFILE: "", ...(launch.backend === "script" ? { SHELL: "/bin/sh" } : {}) } } });
    await terminal.settle(whole(input["wait_ms"], 1500, 0, 30_000), 200, () => ctx.signal.aborted || ctx.waitInterrupted?.() === true);
    return launched.warning ? `${shown(terminal)}\n[${launched.warning}]` : shown(terminal);
  },
};

export const terminalReadTool: Tool = {
  name: "terminal_read",
  description: "Legge lo schermo di un terminale aperto con terminal_open. Senza id elenca i terminali della conversazione.",
  schema: { type: "object", properties: {
    id: ID_SCHEMA, wait_ms: WAIT_SCHEMA,
    history_lines: { type: "integer", minimum: 0, maximum: MAX_HISTORY, description: "Quante righe gia' uscite dallo schermo aggiungere" },
  } },
  handler: async (input, ctx) => {
    ctx.signal.throwIfAborted();
    if (input["id"] === undefined) {
      const list = terminalManager.list(ctx.sessionId);
      return list.length ? list.map(terminal => `${terminal.id} [${terminal.heldByPerson ? "in mano alla persona" : terminal.running ? "in corso" : "chiuso"}] ${terminal.command.slice(0, 200)}`).join("\n") : "nessun terminale aperto";
    }
    const terminal = find(input, ctx);
    if (!isTerminal(terminal)) return terminal;
    await terminal.settle(whole(input["wait_ms"], 0, 0, 30_000), 250, () => ctx.signal.aborted || ctx.waitInterrupted?.() === true);
    ctx.signal.throwIfAborted();
    return shown(terminal, whole(input["history_lines"], 0, 0, MAX_HISTORY));
  },
};

function writeSteps(input: Record<string, unknown>, terminal: InteractiveTerminal): readonly TerminalStep[] | string {
  const text = input["text"] ?? "", keys = input["keys"] ?? [];
  if (typeof text !== "string" || text.length > MAX_TEXT) return `text deve essere un testo di massimo ${MAX_TEXT} caratteri`;
  if (!Array.isArray(keys) || keys.length > MAX_KEYS || keys.some(key => typeof key !== "string")) return `keys deve essere un elenco di massimo ${MAX_KEYS} tasti`;
  const typed = textSteps(text);
  if (!typed) return "text contiene caratteri di controllo: per i tasti speciali usa keys";
  const pressed = keys.map(key => keyStep(key, terminal.applicationCursor)), unknown = pressed.findIndex(step => !step);
  if (unknown >= 0) return `tasto sconosciuto: ${String(keys[unknown]).slice(0, 40)}. Tasti validi: ${KEY_NAMES}`;
  const steps = [...typed, ...pressed as TerminalStep[]];
  return steps.length ? steps : missingParamError("text", input, '{"id":"shell1","text":"ls","keys":["enter"]}');
}

export const terminalWriteTool: Tool = {
  name: "terminal_write",
  description: "Scrive in un terminale aperto con terminal_open: prima text, poi keys. Ogni scrittura passa dagli stessi controlli di bash. "
    + "Un a capo in text vale Invio. Se usi frecce, Tab o altri tasti che cambiano la riga, premi Invio in una chiamata successiva, dopo aver letto lo schermo. "
    + "Non scrivere mai password o codici: usa terminal_handover.",
  schema: { type: "object", properties: {
    id: ID_SCHEMA, text: { type: "string", maxLength: MAX_TEXT, description: "Testo da scrivere" },
    keys: { type: "array", maxItems: MAX_KEYS, items: { type: "string" }, description: "Tasti da premere dopo il testo: " + KEY_NAMES },
    wait_ms: WAIT_SCHEMA,
  }, required: ["id"] },
  handler: async (input, ctx) => {
    ctx.signal.throwIfAborted();
    const terminal = find(input, ctx);
    if (!isTerminal(terminal)) return terminal;
    if (!terminal.running) return toolFailure("il terminale e' chiuso: aprine un altro con terminal_open");
    const steps = writeSteps(input, terminal);
    if (typeof steps === "string") return toolFailure(steps);
    const before = terminal.inputLine, plan = planInput(before, steps), line = terminal.cursorLine();
    if (plan.unseenEdit) return toolFailure("non premo Invio su una riga appena cambiata con tasti speciali: manda prima quei tasti, leggi lo schermo, poi premi Invio");
    if (plan.submits && plan.uncertain && terminal.lineIsPrivate) return toolFailure("la riga sullo schermo contiene testo scritto dalla persona: annullala con ctrl+c e scrivi tu il comando");
    const firstLine = steps[0]!.effect === "text" ? steps[0]!.data : "";
    const pressed = steps.filter(step => step.effect !== "text").map(step => step.label);
    const text = steps.filter(step => step.effect === "text" || step.effect === "submit" && step.label === "enter").map(step => step.effect === "text" ? step.data : "\n").join("").trimEnd();
    const detail = [`Terminale ${terminal.id}: ${terminal.command.slice(0, 200)}`, ...(text ? [`Scrive: ${text}`] : []),
      ...(pressed.length ? [`Tasti: ${pressed.join(", ")}`] : []), ...(line.trim() ? [`Riga sullo schermo: ${line.trimEnd()}`] : [])].join("\n");
    const refusal = await authorizeShellText({ commands: plan.commands, uncertain: plan.uncertain, detail, cwd: ctx.cwd, kind: "posix",
      ...(plan.submits ? { shownLine: terminal.cursorLine(firstLine) } : {}) }, ctx);
    if (refusal) return toolFailure(refusal);
    if (terminal.heldByPerson || terminal.inputLine !== before) return toolFailure("il terminale e' cambiato durante la conferma: rileggilo e riprova");
    if (plan.submits && plan.uncertain && terminal.cursorLine() !== line) return toolFailure("la riga sullo schermo e' cambiata durante la conferma: rileggila e riprova");
    terminal.type(steps.map(step => step.data).join(""), plan.line);
    await terminal.settle(whole(input["wait_ms"], 1000, 0, 30_000), 150, () => ctx.signal.aborted || ctx.waitInterrupted?.() === true);
    return shown(terminal);
  },
};

export const terminalHandoverTool: Tool = {
  name: "terminal_handover",
  description: "Passa la tastiera di un terminale alla persona, per esempio per una password, un codice o un accesso, e aspetta che la restituisca. "
    + "Non vedrai nulla di cio' che scrive o legge in quel momento: al ritorno trovi solo lo schermo da li' in poi.",
  schema: { type: "object", properties: {
    id: ID_SCHEMA, reason: { type: "string", description: "Cosa deve fare la persona, in una frase semplice" },
  }, required: ["id", "reason"] },
  handler: async (input, ctx) => {
    ctx.signal.throwIfAborted();
    const terminal = find(input, ctx);
    if (!isTerminal(terminal)) return terminal;
    if (!terminal.running) return toolFailure("il terminale e' chiuso");
    const reason = String(input["reason"] ?? "").trim().slice(0, 300);
    if (!reason) return toolFailure(missingParamError("reason", input, '{"id":"shell1","reason":"Scrivi la password"}'));
    const outcome = ctx.handTerminal ? await ctx.handTerminal({ terminal, reason }, ctx.signal) : "unavailable";
    ctx.signal.throwIfAborted();
    if (outcome === "unavailable") return toolFailure("qui non c'e' una persona a cui passare il terminale. Non chiedere la password in chat: di' all'utente quale comando eseguire nel suo terminale.");
    if (outcome === "declined") return toolFailure("la persona non ha preso il terminale. Chiedile come vuole proseguire.");
    await terminal.settle(300, 100);
    return (terminal.running ? "Il controllo del terminale e' tornato a te." : "Il programma e' terminato mentre il terminale era in mano alla persona.")
      + " Cio' che e' successo nel frattempo resta privato; se lo schermo e' vuoto premi Invio per rivedere il prompt.\n" + shown(terminal);
  },
};

export const terminalCloseTool: Tool = {
  name: "terminal_close",
  description: "Chiude un terminale aperto con terminal_open e ferma tutti i programmi avviati al suo interno.",
  schema: { type: "object", properties: { id: ID_SCHEMA }, required: ["id"] },
  handler: async (input, ctx) => {
    ctx.signal.throwIfAborted();
    const terminal = find(input, ctx);
    if (!isTerminal(terminal)) return terminal;
    if (terminal.running) {
      if (!await ctx.confirm("process_stop", `Chiudi il terminale ${terminal.id}: ${terminal.command.slice(0, 200)}`, ctx.signal)) return toolFailure("chiusura non autorizzata");
      ctx.signal.throwIfAborted();
      if (terminal.heldByPerson) return toolFailure("il terminale e' in mano alla persona: aspetta che lo restituisca");
      await terminal.close();
    }
    terminalManager.forget(terminal.id);
    return `terminale ${terminal.id} chiuso`;
  },
};

export const terminalTools: readonly Tool[] = [terminalOpenTool, terminalReadTool, terminalWriteTool, terminalHandoverTool, terminalCloseTool];
