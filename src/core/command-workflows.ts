import { skillFoldersOf, workflowNamesIn, type SkillFolder } from "../skills/skill-folder.js";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { projectStateDir } from "./env-paths.js";
import { processAlive } from "./process-alive.js";
import {
  PREVIOUS_NAMES, RESERVED_NAMES, RUN_NAMES, VARIABLE_NAME, capture, compilePattern, quoteFor, fillPlaceholders, renderValue, stepKey, stepScopeNames, truthy, unknownPlaceholders,
} from "./workflow-template.js";

export const WORKFLOW_SHELLS = ["auto", "bash", "sh", "powershell"] as const;
export type WorkflowShell = typeof WORKFLOW_SHELLS[number];
export const STEP_CONDITIONS = ["success", "failure", "always"] as const;
export type StepCondition = typeof STEP_CONDITIONS[number];

export interface WorkflowInput { readonly name: string; readonly description?: string; readonly default?: string; readonly required?: boolean }

export interface WorkflowStep {
  readonly name: string;
  readonly run?: string;
  readonly prompt?: string;
  readonly tool?: string;
  readonly args?: Readonly<Record<string, unknown>>;
  readonly model?: string;
  readonly shell?: WorkflowShell;
  readonly timeout_seconds?: number;
  readonly continue_on_error?: boolean;
  readonly vault_env?: Readonly<Record<string, string>>;
  readonly if?: StepCondition;
  readonly when?: string;
  readonly success_exit_codes?: readonly number[];
  readonly success_if?: string;
  readonly fail_if?: string;
  readonly capture?: Readonly<Record<string, string>>;
}

export interface CommandWorkflow {
  readonly name: string;
  readonly description: string;
  readonly inputs?: readonly WorkflowInput[];
  readonly steps: readonly WorkflowStep[];
  readonly output?: string;
  readonly created_by: "model" | "user";
  readonly updated_at: string;
}

export type StepState = "pending" | "running" | "succeeded" | "failed" | "skipped" | "stopped";
export type RunState = "running" | "succeeded" | "failed" | "stopped" | "interrupted";

export interface StepRecord {
  readonly name: string;
  readonly kind?: "run" | "prompt" | "tool";
  readonly command: string;
  readonly state: StepState;
  readonly started_at?: string;
  readonly duration_ms?: number;
  readonly exit_code?: number | null;
  readonly reason?: string;
  readonly output: string;
  readonly log?: string;
}

export interface CommandWorkflowRun {
  readonly id: string;
  readonly workflow: string;
  readonly session_id: string;
  readonly origin: "model" | "user";
  readonly pid: number;
  readonly started_at: string;
  readonly ended_at?: string;
  readonly state: RunState;
  readonly inputs?: Readonly<Record<string, string>>;
  readonly vars?: Readonly<Record<string, string>>;
  readonly result?: string;
  readonly steps: readonly StepRecord[];
}

export interface StepOutcome { readonly ok: boolean; readonly output: string; readonly exitCode?: number | null }
/** `onOutput` receives what a step prints while it runs, so the run shows it live. */
export type StepRunner = (step: WorkflowStep, signal: AbortSignal, text: string, onOutput?: (chunk: string) => void) => Promise<StepOutcome>;

const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const BLOCKED_STEP_TOOLS = new Set(["workflow", "resolve", "execute"]);

export function toolStepText(tool: string, args: unknown): string {
  return `${tool} ${JSON.stringify(args ?? {})}`;
}
const OUTPUT_TAIL = 8000;
const LIVE_OUTPUT_MS = 300;
const LOG_LIMIT = 2_000_000;
const SCOPE_OUTPUT_LIMIT = 64000;
const RUNS_PER_WORKFLOW = 20;
const MAX_STEPS = 50;

function requiredRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label}: serve un oggetto`);
  return value as Record<string, unknown>;
}

function requiredText(value: unknown, label: string, max: number): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label}: testo obbligatorio`);
  if (value.length > max) throw new Error(`${label}: massimo ${max} caratteri`);
  return value;
}

function onlyKnown(raw: Record<string, unknown>, known: readonly string[], label: string): void {
  const unknown = Object.keys(raw).filter(key => !known.includes(key));
  if (unknown.length) throw new Error(`${label}: campi non previsti ${unknown.join(", ")} (ammessi: ${known.join(", ")})`);
}

function variableName(value: unknown, label: string, taken: ReadonlySet<string>): string {
  if (typeof value !== "string" || !VARIABLE_NAME.test(value) || RESERVED_NAMES.has(value)) throw new Error(`${label}: nome di variabile non valido (lettere, cifre, _; non previous/steps/run)`);
  if (taken.has(value)) throw new Error(`${label}: la variabile ${value} esiste gia'`);
  return value;
}

export function validateWorkflowName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (!NAME.test(name)) throw new Error("Nome workflow non valido: minuscole, cifre e trattini, massimo 63 caratteri (es. deploy-staging)");
  return name;
}

function validateInputs(value: unknown): WorkflowInput[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 32) throw new Error("inputs: lista di al massimo 32 input");
  const names = new Set<string>();
  return value.map((item, index) => {
    const raw = requiredRecord(item, `inputs[${index}]`), label = `inputs[${index}]`;
    onlyKnown(raw, ["name", "description", "default", "required"], label);
    const input: { -readonly [K in keyof WorkflowInput]: WorkflowInput[K] } = { name: variableName(raw["name"], `${label}.name`, names) };
    names.add(input.name);
    if (raw["description"] !== undefined) input.description = requiredText(raw["description"], `${label}.description`, 300).trim();
    if (raw["default"] !== undefined) {
      if (typeof raw["default"] !== "string" && typeof raw["default"] !== "number" && typeof raw["default"] !== "boolean") throw new Error(`${label}.default: testo, numero o booleano`);
      input.default = String(raw["default"]);
    }
    if (raw["required"] !== undefined) {
      if (typeof raw["required"] !== "boolean") throw new Error(`${label}.required: true o false`);
      input.required = raw["required"];
    }
    return input;
  });
}

export function validateStep(value: unknown, index: number, known: ReadonlySet<string> = new Set(), takenVariables: ReadonlySet<string> = new Set()): WorkflowStep {
  const raw = requiredRecord(value, `Passo ${index + 1}`), label = `Passo ${index + 1}`;
  onlyKnown(raw, ["name", "run", "prompt", "tool", "args", "model", "shell", "timeout_seconds", "continue_on_error", "vault_env", "if", "when", "success_exit_codes", "success_if", "fail_if", "capture"], label);
  if (["run", "prompt", "tool"].filter(key => raw[key] !== undefined).length !== 1) throw new Error(`${label}: serve esattamente uno fra run (comando), prompt (modello) e tool (strumento interno di Talos)`);
  const step: { -readonly [K in keyof WorkflowStep]: WorkflowStep[K] } = { name: requiredText(raw["name"], `${label}.name`, 100).trim() };
  if (raw["run"] !== undefined) step.run = requiredText(raw["run"], `${label}.run`, 20000);
  else if (raw["prompt"] !== undefined) step.prompt = requiredText(raw["prompt"], `${label}.prompt`, 20000);
  else {
    const tool = typeof raw["tool"] === "string" ? raw["tool"].trim() : "";
    if (!/^[A-Za-z][\w.:-]{0,99}$/.test(tool)) throw new Error(`${label}.tool: nome esatto di uno strumento di Talos (es. read_file, web_fetch, memory_save)`);
    if (BLOCKED_STEP_TOOLS.has(tool)) throw new Error(`${label}.tool: ${tool} non si usa come passo (un workflow non avvia altri workflow ne' il protocollo resolve/execute)`);
    step.tool = tool;
    step.args = {};
  }
  if (raw["args"] !== undefined) {
    if (!step.tool) throw new Error(`${label}.args: solo per i passi tool`);
    const args = requiredRecord(raw["args"], `${label}.args`);
    if (JSON.stringify(args).length > 100000) throw new Error(`${label}.args: massimo 100000 caratteri`);
    step.args = JSON.parse(JSON.stringify(args)) as Record<string, unknown>;
  }
  if (raw["model"] !== undefined) {
    if (!step.prompt || typeof raw["model"] !== "string" || !/^[\w./:@-]{1,200}$/.test(raw["model"])) throw new Error(`${label}.model: solo per prompt, es. anthropic/claude-haiku-4-5`);
    step.model = raw["model"];
  }
  if (raw["shell"] !== undefined) {
    if (!step.run || !WORKFLOW_SHELLS.includes(raw["shell"] as WorkflowShell)) throw new Error(`${label}.shell: solo per run, ${WORKFLOW_SHELLS.join(", ")}`);
    step.shell = raw["shell"] as WorkflowShell;
  }
  if (raw["timeout_seconds"] !== undefined) {
    const seconds = raw["timeout_seconds"];
    if (typeof seconds !== "number" || !Number.isInteger(seconds) || seconds < 1 || seconds > 3600) throw new Error(`${label}.timeout_seconds: intero da 1 a 3600`);
    step.timeout_seconds = seconds;
  }
  if (raw["continue_on_error"] !== undefined) {
    if (typeof raw["continue_on_error"] !== "boolean") throw new Error(`${label}.continue_on_error: true o false`);
    step.continue_on_error = raw["continue_on_error"];
  }
  if (raw["vault_env"] !== undefined) {
    const bindings = requiredRecord(raw["vault_env"], `${label}.vault_env`), entries = Object.entries(bindings);
    if (!step.run || entries.length > 32 || entries.some(([key, name]) => !VARIABLE_NAME.test(key) || typeof name !== "string" || !VARIABLE_NAME.test(name))) throw new Error(`${label}.vault_env: solo per run, VARIABILE -> NOME_NEL_VAULT, solo nomi`);
    step.vault_env = Object.fromEntries(entries) as Record<string, string>;
  }
  if (raw["if"] !== undefined) {
    if (!STEP_CONDITIONS.includes(raw["if"] as StepCondition)) throw new Error(`${label}.if: ${STEP_CONDITIONS.join(", ")}`);
    step.if = raw["if"] as StepCondition;
  }
  if (raw["when"] !== undefined) step.when = requiredText(raw["when"], `${label}.when`, 2000);
  if (raw["success_exit_codes"] !== undefined) {
    const codes = raw["success_exit_codes"];
    if (!step.run || !Array.isArray(codes) || !codes.length || codes.length > 32 || codes.some(code => typeof code !== "number" || !Number.isInteger(code) || code < 0 || code > 255)) throw new Error(`${label}.success_exit_codes: solo per run, interi 0-255 (es. [0, 1])`);
    step.success_exit_codes = [...codes as number[]];
  }
  for (const key of ["success_if", "fail_if"] as const) if (raw[key] !== undefined) { step[key] = requiredText(raw[key], `${label}.${key}`, 2000); compilePattern(step[key]!, `${label}.${key}`); }
  if (raw["capture"] !== undefined) {
    const entries = Object.entries(requiredRecord(raw["capture"], `${label}.capture`)), taken = new Set(takenVariables);
    if (!entries.length || entries.length > 32) throw new Error(`${label}.capture: da 1 a 32 variabili`);
    step.capture = Object.fromEntries(entries.map(([name, pattern]) => {
      variableName(name, `${label}.capture`, taken); taken.add(name);
      const source = requiredText(pattern, `${label}.capture.${name}`, 2000); compilePattern(source, `${label}.capture.${name}`);
      return [name, source];
    }));
  }
  for (const [field, value] of [["run", step.run], ["prompt", step.prompt], ["args", step.args ? JSON.stringify(step.args) : undefined], ["when", step.when]] as const) {
    const unknown = value ? unknownPlaceholders(value, known) : [];
    if (unknown.length) throw new Error(`${label}.${field}: segnaposto sconosciuti ${unknown.map(name => `{{${name}}}`).join(", ")}; disponibili qui: ${[...known].map(name => `{{${name}}}`).join(", ") || "nessuno"}`);
  }
  return step;
}

export function validateWorkflow(value: unknown, createdBy: "model" | "user" = "model", now = new Date()): CommandWorkflow {
  const raw = requiredRecord(value, "Workflow");
  onlyKnown(raw, ["name", "description", "inputs", "steps", "output", "created_by", "updated_at"], "Workflow");
  const steps = raw["steps"];
  if (!Array.isArray(steps) || !steps.length) throw new Error("Workflow: steps deve avere almeno un passo");
  if (steps.length > MAX_STEPS) throw new Error(`Workflow: massimo ${MAX_STEPS} passi`);
  const inputs = validateInputs(raw["inputs"]);
  const known = new Set(inputs.map(input => input.name)), variables = new Set(known), names = new Set<string>();
  const validated = steps.map((item, index) => {
    const step = validateStep(item, index, new Set([...known, ...(index ? PREVIOUS_NAMES : [])]), variables);
    if (names.has(step.name)) throw new Error(`Workflow: passo duplicato "${step.name}"`);
    names.add(step.name);
    for (const name of Object.keys(step.capture ?? {})) { known.add(name); variables.add(name); }
    for (const name of stepScopeNames(step.name)) known.add(name);
    return step;
  });
  const workflow: { -readonly [K in keyof CommandWorkflow]: CommandWorkflow[K] } = {
    name: validateWorkflowName(raw["name"]),
    description: requiredText(raw["description"], "description", 500).trim(),
    steps: validated,
    created_by: raw["created_by"] === "user" ? "user" : raw["created_by"] === "model" ? "model" : createdBy,
    updated_at: typeof raw["updated_at"] === "string" ? raw["updated_at"] : now.toISOString(),
  };
  if (inputs.length) workflow.inputs = inputs;
  if (raw["output"] !== undefined) {
    const template = requiredText(raw["output"], "output", 8000), finalKnown = new Set([...known, ...PREVIOUS_NAMES, ...RUN_NAMES]);
    const unknown = unknownPlaceholders(template, finalKnown);
    if (unknown.length) throw new Error(`output: segnaposto sconosciuti ${unknown.map(name => `{{${name}}}`).join(", ")}`);
    workflow.output = template;
  }
  return workflow;
}

export function resolveInputs(workflow: CommandWorkflow, given: Readonly<Record<string, unknown>> = {}): Record<string, string> {
  const declared = workflow.inputs ?? [], unknown = Object.keys(given).filter(name => !declared.some(input => input.name === name));
  if (unknown.length) throw new Error(`Input non previsti dal workflow ${workflow.name}: ${unknown.join(", ")}`);
  const values: Record<string, string> = {};
  for (const input of declared) {
    const value = given[input.name] !== undefined && given[input.name] !== null ? String(given[input.name]) : input.default;
    if (value === undefined) {
      if (input.required !== false) throw new Error(`Manca l'input ${input.name}${input.description ? ` (${input.description})` : ""}: passalo in inputs`);
      values[input.name] = "";
    } else {
      if (value.length > 4000) throw new Error(`Input ${input.name}: massimo 4000 caratteri`);
      values[input.name] = value;
    }
  }
  return values;
}

function writeJsonAtomic(file: string, value: unknown): void {
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  renameSync(temporary, file);
}

export class CommandWorkflowStore {
  readonly directory: string;
  readonly runsDirectory: string;
  constructor(private readonly cwd: string, env: NodeJS.ProcessEnv, private readonly givenFolders?: readonly SkillFolder[]) {
    const root = projectStateDir(cwd, env);
    this.directory = join(root, "workflows");
    this.runsDirectory = join(root, "workflow-runs");
  }
  private file(name: string): string {
    const file = validateWorkflowName(name) + ".json", own = join(this.directory, file);
    return existsSync(own) ? own : this.skillFolders.map(folder => join(folder.path, "workflows", file)).find(path => existsSync(path)) ?? own;
  }
  private get skillFolders(): readonly SkillFolder[] { return this.givenFolders ?? skillFoldersOf(this.cwd); }
  skillOf(name: string): string | undefined {
    const file = this.file(name);
    return this.skillFolders.find(folder => file === join(folder.path, "workflows", name.trim() + ".json"))?.name;
  }
  private runFile(id: string): string {
    if (!/^[\w-]{1,100}$/.test(id)) throw new Error("ID esecuzione non valido");
    return join(this.runsDirectory, id + ".json");
  }
  list(): { workflows: CommandWorkflow[]; errors: string[] } {
    const workflows: CommandWorkflow[] = [], errors: string[] = [], own = existsSync(this.directory) ? readdirSync(this.directory).filter(name => name.endsWith(".json")) : [];
    const packed = this.skillFolders.flatMap(folder => workflowNamesIn(folder.path)).map(name => name + ".json");
    for (const entry of [...new Set([...own, ...packed])].sort().slice(0, 500)) {
      try {
        const file = this.file(entry.slice(0, -5));
        if (statSync(file).size > 512000) throw new Error("file troppo grande");
        const workflow = validateWorkflow(JSON.parse(readFileSync(file, "utf8")));
        if (workflow.name + ".json" !== entry) throw new Error(`il nome nel file (${workflow.name}) non corrisponde`);
        workflows.push(workflow);
      } catch (error) { errors.push(`${entry}: ${(error as Error).message}`); }
    }
    return { workflows, errors };
  }
  read(name: string): CommandWorkflow | undefined {
    const file = this.file(name);
    return existsSync(file) ? validateWorkflow(JSON.parse(readFileSync(file, "utf8"))) : undefined;
  }
  save(workflow: CommandWorkflow, skill?: string): CommandWorkflow {
    const validated = validateWorkflow(workflow, workflow.created_by), folder = skill ? this.skillFolders.find(item => item.name === skill) : undefined;
    if (skill && !folder) throw new Error(`Skill ${skill} non trovata, o senza una sua cartella`);
    const file = folder ? join(folder.path, "workflows", validated.name + ".json") : this.file(validated.name);
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeJsonAtomic(file, validated);
    return validated;
  }
  delete(name: string): boolean {
    const file = this.file(name);
    if (!existsSync(file)) return false;
    rmSync(file, { force: true });
    return true;
  }
  saveRun(run: CommandWorkflowRun): void {
    mkdirSync(this.runsDirectory, { recursive: true, mode: 0o700 });
    writeJsonAtomic(this.runFile(run.id), run);
  }
  writeLog(runId: string, index: number, output: string): string {
    const directory = join(this.runsDirectory, runId);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = join(directory, `${index + 1}.log`);
    writeFileSync(file, output.length > LOG_LIMIT ? output.slice(-LOG_LIMIT) : output, { mode: 0o600 });
    return file;
  }
  readLog(step: StepRecord): string {
    try { return step.log && step.log.startsWith(this.runsDirectory) ? readFileSync(step.log, "utf8") : step.output; } catch { return step.output; }
  }
  readRun(id: string): CommandWorkflowRun | undefined {
    const file = this.runFile(id);
    if (!existsSync(file)) return undefined;
    return this.settle(JSON.parse(readFileSync(file, "utf8")) as CommandWorkflowRun);
  }
  runs(workflow?: string): CommandWorkflowRun[] {
    if (!existsSync(this.runsDirectory)) return [];
    const runs: CommandWorkflowRun[] = [];
    for (const entry of readdirSync(this.runsDirectory).filter(name => name.endsWith(".json"))) {
      try {
        const run = JSON.parse(readFileSync(join(this.runsDirectory, entry), "utf8")) as CommandWorkflowRun;
        if (!workflow || run.workflow === workflow) runs.push(this.settle(run));
      } catch { }
    }
    return runs.sort((a, b) => b.started_at.localeCompare(a.started_at));
  }
  lastRun(workflow: string): CommandWorkflowRun | undefined { return this.runs(workflow)[0]; }
  prune(workflow: string, keep = RUNS_PER_WORKFLOW): void {
    for (const run of this.runs(workflow).filter(run => run.state !== "running").slice(keep)) {
      rmSync(this.runFile(run.id), { force: true });
      rmSync(join(this.runsDirectory, run.id), { recursive: true, force: true });
    }
  }
  private settle(run: CommandWorkflowRun): CommandWorkflowRun {
    if (run.state !== "running" || processAlive(run.pid)) return run;
    return { ...run, state: "interrupted", steps: run.steps.map(step => step.state === "running" ? { ...step, state: "stopped" } : step.state === "pending" ? { ...step, state: "skipped" } : step) };
  }
}

function tail(output: string, limit = OUTPUT_TAIL): string {
  return output.length > limit ? "…" + output.slice(-limit) : output;
}

export function newRun(workflow: CommandWorkflow, sessionId: string, origin: "model" | "user", id: string = randomUUID(), now = new Date(), inputs: Readonly<Record<string, string>> = {}): CommandWorkflowRun {
  return {
    id, workflow: workflow.name, session_id: sessionId, origin, pid: process.pid, started_at: now.toISOString(), state: "running",
    ...(Object.keys(inputs).length ? { inputs } : {}),
    steps: workflow.steps.map(step => ({ name: step.name, kind: step.prompt !== undefined ? "prompt" : step.tool !== undefined ? "tool" : "run", command: step.run ?? step.prompt ?? toolStepText(step.tool ?? "", step.args), state: "pending", output: "" })),
  };
}

export function judgeStep(step: WorkflowStep, outcome: StepOutcome): { ok: boolean; reason?: string } {
  const code = typeof outcome.exitCode === "number" ? outcome.exitCode : undefined;
  let ok = step.success_exit_codes && code !== undefined ? step.success_exit_codes.includes(code) : outcome.ok;
  if (!ok) return { ok, reason: code !== undefined ? `exit ${code}` : "errore" };
  if (step.fail_if && compilePattern(step.fail_if, "fail_if").test(outcome.output)) return { ok: false, reason: `output corrisponde a fail_if /${step.fail_if}/` };
  if (step.success_if && !compilePattern(step.success_if, "success_if").test(outcome.output)) return { ok: false, reason: `output senza success_if /${step.success_if}/` };
  return { ok };
}

function stepScope(run: CommandWorkflowRun, vars: Readonly<Record<string, string>>, index: number): Record<string, string> {
  const scope: Record<string, string> = { ...run.inputs, ...vars };
  const facts = (step: StepRecord) => ({ output: tail(step.output, SCOPE_OUTPUT_LIMIT), state: step.state, exit_code: step.exit_code === undefined || step.exit_code === null ? "" : String(step.exit_code) });
  run.steps.slice(0, index).forEach(step => { const key = stepKey(step.name); if (key) for (const [field, value] of Object.entries(facts(step))) scope[`steps.${key}.${field}`] = value; });
  const previous = [...run.steps.slice(0, index)].reverse().find(step => step.state !== "skipped" && step.state !== "pending");
  if (previous) for (const [field, value] of Object.entries(facts(previous))) scope[`previous.${field}`] = value;
  return scope;
}

export async function executeCommandWorkflow(workflow: CommandWorkflow, run: CommandWorkflowRun, options: {
  readonly store: CommandWorkflowStore;
  readonly runStep: StepRunner;
  readonly signal: AbortSignal;
  readonly onUpdate?: (run: CommandWorkflowRun) => void;
}): Promise<CommandWorkflowRun> {
  let current = run, vars: Record<string, string> = {};
  const update = (next: CommandWorkflowRun) => { current = next; options.store.saveRun(current); options.onUpdate?.(current); };
  const setStep = (index: number, step: StepRecord) => update({ ...current, steps: current.steps.map((item, at) => at === index ? step : item) });
  update(current);
  let failed = false;
  for (let index = 0; index < workflow.steps.length; index++) {
    const step = workflow.steps[index]!, base = current.steps[index]!, condition = step.if ?? "success";
    if (options.signal.aborted) { setStep(index, { ...base, state: "skipped" }); continue; }
    if (condition === "success" && failed || condition === "failure" && !failed) {
      setStep(index, { ...base, state: "skipped", reason: condition === "success" ? "un passo precedente e' fallito" : "eseguito solo dopo un fallimento" });
      continue;
    }
    const scope = stepScope(current, vars, index);
    if (step.when !== undefined && !truthy(fillPlaceholders(step.when, scope))) { setStep(index, { ...base, state: "skipped", reason: `when falso: ${step.when}` }); continue; }
    const resolved = step.run !== undefined ? fillPlaceholders(step.run, scope, value => quoteFor(step.shell, value))
      : step.tool !== undefined ? JSON.stringify(renderValue(step.args ?? {}, scope)) : fillPlaceholders(step.prompt ?? "", scope);
    const started = Date.now();
    setStep(index, { ...base, command: step.tool !== undefined ? `${step.tool} ${resolved}` : resolved, state: "running", started_at: new Date(started).toISOString() });
    let outcome: StepOutcome;
    // What the step prints goes into the running step at most every LIVE_OUTPUT_MS, as the terminal shows it.
    let live = "", pushed = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const push = (): void => { timer = undefined; pushed = Date.now(); if (current.steps[index]?.state === "running") setStep(index, { ...current.steps[index]!, output: tail(live) }); };
    const onOutput = (chunk: string): void => {
      live += chunk;
      if (live.length > 4 * OUTPUT_TAIL) live = live.slice(-2 * OUTPUT_TAIL);
      timer ??= setTimeout(push, Math.max(0, LIVE_OUTPUT_MS - (Date.now() - pushed)));
    };
    try { outcome = await options.runStep(step, options.signal, resolved, onOutput); }
    catch (error) { outcome = { ok: false, output: (error as Error).message ?? String(error) }; }
    finally { if (timer) clearTimeout(timer); }
    const stopped = options.signal.aborted, verdict = stopped ? { ok: false, reason: "fermato" } : judgeStep(step, outcome);
    if (!stopped && step.capture) vars = { ...vars, ...capture(outcome.output, step.capture) };
    const log = outcome.output.length > OUTPUT_TAIL ? options.store.writeLog(current.id, index, outcome.output) : undefined;
    setStep(index, {
      ...current.steps[index]!, state: stopped ? "stopped" : verdict.ok ? "succeeded" : "failed",
      duration_ms: Date.now() - started, ...(outcome.exitCode !== undefined ? { exit_code: outcome.exitCode } : {}),
      ...(verdict.reason && !verdict.ok ? { reason: verdict.reason } : {}), output: tail(outcome.output), ...(log ? { log } : {}),
    });
    if (Object.keys(vars).length) update({ ...current, vars });
    if (!verdict.ok && !stopped && !step.continue_on_error) failed = true;
  }
  const state: RunState = options.signal.aborted ? "stopped" : current.steps.some(step => step.state === "failed") ? "failed" : "succeeded";
  const finalScope = { ...stepScope(current, vars, current.steps.length), "run.state": state, "run.failed_step": current.steps.find(step => step.state === "failed")?.name ?? "" };
  update({ ...current, state, ended_at: new Date().toISOString(), ...(workflow.output ? { result: fillPlaceholders(workflow.output, finalScope) } : {}) });
  options.store.prune(workflow.name);
  return current;
}

class CommandWorkflowJobs {
  private readonly controllers = new Map<string, AbortController>();
  private readonly listeners = new Set<(run: CommandWorkflowRun) => void>();
  start(workflow: CommandWorkflow, run: CommandWorkflowRun, options: Omit<Parameters<typeof executeCommandWorkflow>[2], "signal">): Promise<CommandWorkflowRun> {
    if (this.controllers.size >= 8) throw new Error("Troppi workflow in esecuzione: attendi o fermane uno");
    if ([...this.controllers.keys()].some(id => options.store.readRun(id)?.workflow === workflow.name)) throw new Error(`Il workflow ${workflow.name} e' gia' in esecuzione`);
    const controller = new AbortController();
    this.controllers.set(run.id, controller);
    const onUpdate = (next: CommandWorkflowRun): void => {
      options.onUpdate?.(next);
      for (const listener of [...this.listeners]) { try { listener(next); } catch { } }
    };
    return executeCommandWorkflow(workflow, run, { ...options, onUpdate, signal: controller.signal }).finally(() => this.controllers.delete(run.id));
  }
  subscribe(listener: (run: CommandWorkflowRun) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  running(id: string): boolean { return this.controllers.has(id); }
  stop(id: string): boolean {
    const controller = this.controllers.get(id);
    if (!controller) return false;
    controller.abort(new Error("Workflow fermato"));
    return true;
  }
}

export const commandWorkflowJobs = new CommandWorkflowJobs();

export function stepSymbol(state: StepState | RunState): string {
  return state === "succeeded" ? "✓" : state === "failed" ? "✗" : state === "running" ? "•" : state === "pending" ? "○" : state === "skipped" ? "–" : "■";
}

export function formatRun(run: CommandWorkflowRun): string {
  const lines = [`${stepSymbol(run.state)} ${run.workflow} · ${run.state} · ${run.id}`];
  if (run.inputs && Object.keys(run.inputs).length) lines.push("  input: " + Object.entries(run.inputs).map(([key, value]) => `${key}=${value}`).join(", "));
  for (const step of run.steps) {
    const facts = [step.state, step.kind === "prompt" ? "prompt" : step.kind === "tool" ? "tool" : "", step.duration_ms !== undefined ? `${(step.duration_ms / 1000).toFixed(1)} s` : "", step.exit_code !== undefined && step.exit_code !== null ? `exit ${step.exit_code}` : "", step.reason && step.reason !== `exit ${step.exit_code}` ? step.reason : ""].filter(Boolean).join(" · ");
    lines.push(`  ${stepSymbol(step.state)} ${step.name} (${facts})`);
    if ((step.state === "failed" || step.kind === "prompt" && step.state === "succeeded") && step.output.trim()) lines.push(...step.output.trim().split("\n").slice(-12).map(line => "      " + line));
    if (step.log) lines.push(`      log completo: ${step.log}`);
  }
  if (run.vars && Object.keys(run.vars).length) lines.push("  variabili: " + Object.entries(run.vars).map(([key, value]) => `${key}=${value.length > 200 ? value.slice(0, 200) + "…" : value}`).join(", "));
  if (run.result) lines.push("  risultato: " + run.result);
  return lines.join("\n");
}
