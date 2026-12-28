import { errorText } from "./core/values.js";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { installCrashMonitor, writeCrashReport } from "./core/crash-report.js";
import { CliCancelled } from "./core/cli-cancelled.js";
import { TALOS_VERSION } from "./core/version.js";

installCrashMonitor();
if (process.env["TALOS_HEAP_DIAG"]) void import("./core/heap-diagnostics.js").then(module => module.installHeapDiagnostics());
import { bootstrap, type Harness } from "./core/bootstrap.js";
import { installTerminalAskpass } from "./mcp/terminal-prompt.js";
import { proxyUrl } from "./providers/registry.js";
import type { AgentEvent } from "./core/types.js";
import { CliArgumentError, parseCliArgs } from "./core/cli-args.js";
import { cliHelp } from "./core/cli-help.js";
import { InvalidConfigError } from "./core/config.js";
import { advisorAccepted, advisorDisabled, advisorSupportsMain, canAdvise, resolveAdvisorModel, ADVISOR_PROVIDERS } from "./providers/advisor.js";

const cliTranslator = async () => (await import("./tui/cli-text.js")).cliText;

function readStdin(): string {
  try {
    return readFileSync(0, "utf8").trim();
  } catch {
    return "";
  }
}

async function main(): Promise<void> {
  const raw = process.argv.slice(2);
  if (raw[0] === "plugin" && raw[1] === "eval") {
    const { runPluginEvalCommand } = await import("./plugins/eval-cli.js");
    const controller = new AbortController(), interrupt = () => controller.abort();
    process.once("SIGINT", interrupt); process.once("SIGTERM", interrupt);
    try { process.exitCode = await runPluginEvalCommand(raw.slice(2), process.env, text => process.stdout.write(text + "\n"), controller.signal); }
    finally { process.removeListener("SIGINT", interrupt); process.removeListener("SIGTERM", interrupt); }
    return;
  }
  if (raw[0] === "plugin" && (raw[1] === "validate" || raw[1] === "test")) {
    const { runPluginDevCommand } = await import("./tui/plugin-dev-command.js");
    process.exitCode = await runPluginDevCommand(raw.slice(1), text => process.stdout.write(text + "\n"));
    return;
  }
  if (raw[0] === "plugin" && raw[1] === "eval-report") {
    const { runEvalReportCommand } = await import("./plugins/eval-report-cli.js");
    process.exitCode = runEvalReportCommand(raw.slice(2), text => process.stdout.write(text + "\n"));
    return;
  }
  if (raw[0] === "mcp" && (raw[1] === undefined || raw[1] === "serve")) {
    const { runLiveMcp } = await import("./live/live-mcp.js");
    await runLiveMcp(process.env);
    return;
  }
  if (raw[0] === "code-review" && raw[1] === "eval") {
    const { runReviewEvalCommand } = await import("./tui/review-eval-command.js");
    const controller = new AbortController(), interrupt = () => controller.abort();
    process.once("SIGINT", interrupt); process.once("SIGTERM", interrupt);
    try { process.exitCode = await runReviewEvalCommand(raw.slice(2), { cwd: process.cwd(), env: process.env, tr: await cliTranslator(), write: text => process.stdout.write(text + "\n"), signal: controller.signal }); }
    finally { process.removeListener("SIGINT", interrupt); process.removeListener("SIGTERM", interrupt); }
    return;
  }
  if (raw[0] === "mcp" && raw[1] === "add-json") {
    const { runMcpAddCommand, readPipedText } = await import("./tui/mcp-add-command.js");
    process.exitCode = await runMcpAddCommand(raw.slice(2), { env: process.env, tr: await cliTranslator(),
      write: text => process.stdout.write(text + "\n"), read: () => readPipedText(process.stdin) });
    return;
  }
  if (raw[0] === "plugin" && ["list", "install", "update", "enable", "disable", "remove", "details", "init", "configure", "tag", "catalog", "marketplace"].includes(raw[1] ?? "")) {
    process.exitCode = await (await import("./tui/cli-subcommands.js")).runCliSubcommand(raw) ?? 2;
    return;
  }
  if (raw[0] === "mcp" && ["list", "login", "logout"].includes(raw[1] ?? "")) {
    process.exitCode = await (await import("./tui/cli-subcommands.js")).runCliSubcommand(raw) ?? 2;
    return;
  }
  if (raw[0] === "update") {
    const { runTalosUpdateCommand } = await import("./tui/talos-update.js");
    const { updatePaint } = await import("./tui/update-prompt.js");
    process.exitCode = await runTalosUpdateCommand(process.env, text => process.stdout.write(text),
      { tty: Boolean(process.stdout.isTTY), paint: updatePaint(process.stdout) }, raw.slice(1));
    return;
  }
  if (raw[0] === "storage" && ["clean", "help", "--help", "-h"].includes(raw[1] ?? "")) {
    const tr = await cliTranslator();
    const { runStorageCommand } = await import("./core/storage-clean.js");
    process.exitCode = runStorageCommand(raw.slice(1), process.env, (text) => process.stdout.write(text + "\n"), tr);
    return;
  }
  if (["auth", "dashboard", "enterprise", "models", "sessions", "schema", "stats"].includes(raw[0] ?? "")) {
    process.exitCode = await (await import("./tui/cli-subcommands.js")).runCliSubcommand(raw) ?? 2;
    return;
  }
  let args: ReturnType<typeof parseCliArgs>;
  try {
    args = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof CliArgumentError) {
      const { cliArgumentText, cliText: tr } = await import("./tui/cli-text.js");
      process.stderr.write(`${tr("Errore: {reason}", "Error: {reason}", { reason: cliArgumentText(err) })}\n${tr("Scrivi 'talos --help' per vedere tutte le opzioni.", "Type 'talos --help' to see all the options.")}\n`);
      process.exitCode = err.exitCode;
      return;
    }
    throw err;
  }
  if (args.help) {
    const { cliLanguage } = await import("./tui/cli-language.js");
    process.stdout.write(cliHelp(cliLanguage(process.env)) + "\n");
    return;
  }
  if (args.version) {
    process.stdout.write(`Talos ${TALOS_VERSION}\n`);
    return;
  }

  const { offerStartupUpdate } = await import("./tui/talos-update.js");
  const updateExitCode = args.initOnly ? null : await offerStartupUpdate(args, args.offline ? { ...process.env, TALOS_OFFLINE: "1" } : process.env);
  if (updateExitCode !== null) {
    process.exitCode = updateExitCode;
    return;
  }

  if (!args.initOnly) await installTerminalAskpass(process.env);
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (args.config) env.TALOS_CONFIG = args.config;
  if (args.promptTemplates.length) {
    env.TALOS_PROMPT_TEMPLATES = [env.TALOS_PROMPT_TEMPLATES, ...args.promptTemplates]
      .filter(Boolean)
      .join(",");
  }
  if (args.skills.length) {
    env.TALOS_SKILLS = [env.TALOS_SKILLS, ...args.skills].filter(Boolean).join(",");
  }
  if (args.noSkills) env.TALOS_NO_SKILLS = "1";
  if (args.safeMode) env.TALOS_SAFE_MODE = "1";
  if (args.offline) env.TALOS_OFFLINE = "1";
  if (args.agent) env.TALOS_AGENT = args.agent;
  if (args.pluginDirs.length || args.pluginUrls.length) {
    const { sessionPluginDirs } = await import("./plugins/session-plugin-dirs.js");
    try {
      const prepared = await sessionPluginDirs(args.pluginDirs, args.pluginUrls, process.cwd(), env);
      if (prepared.value) env.TALOS_PLUGIN_DIRS = prepared.value;
      process.once("exit", prepared.cleanup);
    } catch (err) {
      const tr = await cliTranslator();
      process.stderr.write(tr("Errore: {reason}", "Error: {reason}", { reason: (err as Error).message }) + "\n");
      process.exitCode = 2;
      return;
    }
  }
  const launch = (await import("./tui/cli-launch.js")).launchEnvironment(args, { env, cwd: process.cwd(), warn: text => process.stderr.write(text + "\n") });
  if (!launch) { process.exitCode = 2; return; }
  Object.assign(env, launch);
  if (args.vibeMode) env.TALOS_VIBE_MODE = args.vibeMode;
  const yolo = args.yolo && (await import("./core/managed-policy.js")).permitsBypass(env);
  if (yolo) env.TALOS_PERM_MODE = "bypassPermissions";
  else if (args.yolo) process.stderr.write((await cliTranslator())("Le regole aziendali non permettono --yolo: le conferme restano attive", "Company rules do not allow --yolo: confirmations stay on") + "\n");
  if (args.maxTurns) env.TALOS_LIMIT_TURNS = String(args.maxTurns);
  if (args.maxTokens) env.TALOS_LIMIT_TOKENS = String(args.maxTokens);
  if (args.maxCost) env.TALOS_LIMIT_COST = String(args.maxCost);
  if (args.dev) env.TALOS_NO_ONBOARDING = "1";
  if (args.advisor !== undefined) env.TALOS_ADVISOR_MODEL = args.advisor;
  if (args.effort) env.TALOS_EFFORT = args.effort;
  if (args.fallbackModel) env.TALOS_FALLBACK_MODEL = args.fallbackModel;
  if (args.tools !== undefined) env.TALOS_TOOLS = args.tools.join(",") || "none";
  if (args.excludeTools.length) {
    env.TALOS_EXCLUDE_TOOLS = [env.TALOS_EXCLUDE_TOOLS, ...args.excludeTools].filter(Boolean).join(",");
  }
  const proxy = proxyUrl(env);
  if (proxy) {
    env.HTTPS_PROXY = env.HTTPS_PROXY || proxy;
    env.HTTP_PROXY = env.HTTP_PROXY || proxy;
  }
  (await import("./core/network.js")).applyNetworkSettings(env);
  if (args.approve) env.TALOS_DEFAULT_TRUST = "trust";
  else if (args.noApprove) env.TALOS_DEFAULT_TRUST = "deny";

  if (args.mode === "doctor") {
    const tr = await cliTranslator();
    const { runDoctor, renderDoctorReport, doctorExitCode } = await import("./core/doctor.js");
    const { apiConnectivityCheck, withCheck } = await import("./core/doctor-connectivity.js");
    const base = runDoctor({ cwd: args.cwd, model: args.model, env }, { tr });
    const report = withCheck(base, await apiConnectivityCheck({ model: args.model, env }, undefined, tr));
    process.stdout.write((args.json ? JSON.stringify(report, null, 2) : renderDoctorReport(report, tr)) + "\n");
    process.exitCode = doctorExitCode(report);
    return;
  }

  const { prepareStartupConfig } = await import("./tui/config-recovery.js");
  if (!await prepareStartupConfig(
    { cwd: args.cwd, model: args.model, env },
    args.mode === "tui" && Boolean(process.stdin.isTTY && process.stdout.isTTY),
  )) {
    process.exitCode = 2;
    return;
  }

  if (args.mode === "acp") {
    const { startAcpServer } = await import("./acp/server.js");
    const { acpAuthMethods, acpHarnessOpener, acpSessionForker, acpSessionLister, acpSessionRemover } = await import("./acp/harness-opener.js");
    startAcpServer({
      io: { input: process.stdin, write: (line) => { process.stdout.write(line); } },
      open: acpHarnessOpener({ env, yolo, ...(args.model ? { model: args.model } : {}), ...(args.effort ? { effort: args.effort } : {}), fsRoots: args.addDirs }),
      list: acpSessionLister(env),
      fork: acpSessionForker(env),
      remove: acpSessionRemover(env),
      authMethods: acpAuthMethods(),
      onClose: () => { setTimeout(() => process.exit(typeof process.exitCode === "number" ? process.exitCode : 0), 3000).unref(); },
    });
    return;
  }

  const trustPrompt = args.mode === "tui" && !args.approve && !args.noApprove
    ? async (resources: readonly string[]): Promise<boolean> => {
      const { promptProjectTrust } = await import("./tui/project-trust-prompt.js");
      return promptProjectTrust({cwd:resolve(args.cwd ?? process.cwd()),resources,env});
    }
    : undefined;
  const opened = await bootstrap({
    clientMode: args.mode === "tui" ? "tui" : args.mode === "print" ? "print" : args.mode === "rpc" ? "rpc" : "sdk",
    cwd: args.cwd,
    fsRoots: args.addDirs,
    model: args.model,
    env,
    trustPrompt,
    sessionId: args.sessionId,
    continueLast: args.continueLast,
    forkSession: args.fork,
    sessionName: args.name,
  });

  const harness = args.worktree === undefined ? opened : await (await import("./tui/launch-worktree.js")).openInWorktree(opened, { name: args.worktree, sessionName: args.name });
  if (harness !== opened && args.mode === "print") process.stderr.write((await cliTranslator())("Copia di lavoro: {path}", "Working copy: {path}", { path: harness.config.cwd }) + "\n");

  const fileTools = args.files ? await import("./tui/launch-files.js") : undefined;
  const attached = fileTools?.launchFiles(args.files!, harness === opened ? process.cwd() : harness.config.cwd, harness);
  if (attached?.problem) {
    process.stderr.write((await cliTranslator())("Errore: {reason}", "Error: {reason}", { reason: attached.problem }) + "\n");
    process.exitCode = 2;
    return finishOneShot(harness);
  }

  if (args.effort) {
    const refusal = await (await import("./providers/effort-choice.js")).checkEffortChoice(harness, args.effort);
    if (refusal) {
      const tr = await cliTranslator();
      const { effortRefusalText } = await import("./tui/cli-effort.js");
      process.stderr.write(tr("Errore: {reason}", "Error: {reason}", { reason: effortRefusalText(refusal, tr) }) + "\n");
      process.exitCode = 2;
      return finishOneShot(harness);
    }
  }

  if (args.fallbackModel) {
    const [{ unavailableFallback }, { fallbackNames }] = await Promise.all([import("./tui/fallback-command.js"), import("./core/model-fallback.js")]);
    (await import("./tui/cli-text.js")).useCliLanguage();
    const reason = unavailableFallback(fallbackNames(args.fallbackModel), name => harness.providers.resolve(name)?.modelId);
    if (reason) { process.stderr.write(reason + "\n"); process.exitCode = 2; return finishOneShot(harness); }
  }

  if (args.advisor !== undefined && !advisorDisabled(env)) {
    const advisor = resolveAdvisorModel(args.advisor);
    const resolved = harness.providers.resolve(harness.config.model);
    const main = resolved?.modelId ?? harness.config.model;
    const tr = await cliTranslator();
    const fail = (reason: string) => { process.stderr.write(tr("Errore: {reason}", "Error: {reason}", { reason }) + "\n"); process.exitCode = 2; return finishOneShot(harness); };
    if (advisor === null && !/^(off|none)$/i.test(args.advisor.trim())) return fail(tr("{name} non è un modello che può dare consigli: usa opus, sonnet, fable, haiku, un modello claude-* oppure off", "{name} is not a model that can give advice: use opus, sonnet, fable, haiku, a claude-* model or off", { name: args.advisor }));
    if (advisor) {
      if (!resolved || !ADVISOR_PROVIDERS.includes(resolved.provider.id)) return fail(tr("il secondo modello che dà consigli funziona solo con i modelli Anthropic, non con {name}", "the second model that gives advice only works with Anthropic models, not with {name}", { name: harness.config.model }));
      if (!advisorSupportsMain(main)) return fail(tr("{name} non può ricevere consigli da un secondo modello", "{name} cannot get advice from a second model", { name: main }));
      if (!canAdvise(advisor)) return fail(tr("{name} non può dare consigli a un altro modello", "{name} cannot give advice to another model", { name: advisor }));
      if (!advisorAccepted(main, advisor)) process.stderr.write(tr("Attenzione: {advisor} è meno capace di {main}, quindi Talos parte senza secondo modello.", "Note: {advisor} is less capable than {main}, so Talos starts without a second model.", { advisor, main }) + "\n");
    }
  }

  if (args.setup) {
    try {
      await harness.host.emit("lifecycle", { event: "Setup", data: { trigger: args.setup, matcher: args.setup } });
      if (args.initOnly) await harness.host.emit("session_start", { reason: "startup" });
    } finally { if (args.initOnly) harness.dispose?.(); }
    if (args.initOnly) return;
  }

  for (const flag of args.extensionFlags) {
    const result = await harness.host.runFlag(flag.name, flag.value);
    if (!result.ok) {
      const tr = await cliTranslator();
      process.stderr.write(tr("Errore: {reason}", "Error: {reason}", { reason: result.reason && !result.unknown ? result.reason : tr("opzione sconosciuta: {name}", "unknown option: {name}", { name: flag.name }) }) + "\n" + tr("Scrivi 'talos --help' per vedere tutte le opzioni.", "Type 'talos --help' to see all the options.") + "\n");
      process.exitCode = 2;
      return finishOneShot(harness);
    }
  }

  if (args.mode === "tui" || args.mode === "rpc") {
    void harness.refreshModels().catch(()=>{});
  }

  if (args.mode === "rpc") {
    const { startRpc } = await import("./rpc/server.js");
    const { createModelControl } = await import("./rpc/model-control.js");
    const { commandSourcesFrom } = await import("./rpc/slash-commands.js");
    const agents = (await import("./rpc/agents.js")).rpcAgents(harness);
    startRpc(harness.deps(async () => yolo), { autoApprove: yolo, models: createModelControl(harness), commands: commandSourcesFrom(harness), extensionHost: harness.host, ...(agents ? { agents } : {}),
      onClose: () => { void finishOneShot(harness); },
      permModes: {
        get: () => harness.config.permMode,
        set: (permMode) => { harness.config = { ...harness.config, permMode }; },
        bypassLevel: () => harness.config.bypassLevel,
        review: async (action, detail, signal, goal) => {
          const resolved = harness.providers.resolve(harness.config.model);
          if (!resolved) return null;
          const { reviewPermission } = await import("./core/permission-review.js");
          return reviewPermission({ provider: resolved.provider, model: resolved.modelId, cwd: harness.config.cwd, action, detail,
            history: harness.session.history(), goal, signal, env: harness.env });
        },
      } });
    await harness.host.emit("session_start", { reason: "startup" });
    if (args.sessionId || args.continueLast) (await import("./rpc/session-notices.js")).announceSessionNotices(harness);
    return;
  }

  if (args.mode === "print") {
    const tr = await cliTranslator();
    const { runtimeError } = await import("./tui/runtime-error.js");
    const { inputIsPiped, readPipedInput, withPipedInput } = await import("./core/piped-input.js");
    const piped = args.prompt && !process.stdin.isTTY && inputIsPiped() ? await readPipedInput(process.stdin) : { text: "" };
    if ("problem" in piped && piped.problem) process.stderr.write((piped.problem === "slow" ? tr("Nessun testo in arrivo dalla pipe: continuo con la sola richiesta", "No text is coming from the pipe: going on with the request alone")
      : tr("Il testo della pipe supera 10 MB: continuo con la sola richiesta", "The piped text is over 10 MB: going on with the request alone")) + "\n");
    const prompt = args.prompt ? withPipedInput(args.prompt, piped.text) : readStdin();
    if (!prompt) {
      process.stderr.write(tr("Manca la richiesta: scrivi talos -p \"richiesta\"", "The request is missing: type talos -p \"request\"") + "\n");
      process.exit(1);
    }
    const { requestedSkill, skillAvailable } = await import("./core/print-skill.js");
    const skillName = requestedSkill(prompt);
    if (skillName !== undefined && !skillAvailable(skillName, harness)) {
      const message = tr("Skill non trovata: {name}", "Skill not found: {name}", { name: skillName });
      if (args.json) process.stdout.write(JSON.stringify({ type: "error", message } satisfies AgentEvent) + "\n");
      else process.stderr.write(tr("Errore: {reason}", "Error: {reason}", { reason: message }) + "\n");
      process.exitCode = 1;
      return finishOneShot(harness);
    }
    for (const notice of (await import("./tui/session-notices.js")).sessionNotices(harness)) process.stderr.write(notice + "\n");
    const seenNodes = new Set(harness.session.nodeChain().map((node) => node.id));
    const controller = new AbortController();
    let finalText = "";
    let failed = false;
    const { budgetWarningText } = await import("./tui/budget-warning.js");
    const { fallbackNotice } = await import("./tui/fallback-command.js");
    const sink = (event: AgentEvent) => {
      if (event.type === "status" && event.category === "fallback" && !args.json) {
        process.stderr.write(fallbackNotice(event) + "\n");
      } else if (event.type === "budget_warning") {
        process.stderr.write(budgetWarningText(event) + "\n");
      } else if (args.json) {
        process.stdout.write(JSON.stringify(event) + "\n");
      } else if (event.type === "text") {
        finalText += event.delta;
      } else if (event.type === "error") {
        process.stderr.write(tr("Errore: {reason}", "Error: {reason}", { reason: runtimeError(event.message) }) + "\n");
      }
      if (event.type === "error") failed = true;
    };
    const { autoApproves } = await import("./tui/perm-mode.js");
    const confirm = async (action: string, detail: string): Promise<boolean> => yolo || harness.config.permMode === "acceptEdits" && autoApproves("acceptEdits", action, detail);
    const deps = harness.deps(confirm);
    const { runTurn } = await import("./core/agent.js");
    let input: Parameters<typeof runTurn>[1] = prompt;
    if (args.prompt && skillName === undefined && args.prompt.includes("@")) {
      const { attachPrintedFiles } = await import("./tui/print-attachments.js");
      const request = await attachPrintedFiles(args.prompt, harness, controller.signal);
      input = typeof request.input === "string" ? withPipedInput(request.input, piped.text) : [...request.input, ...(piped.text ? [{ type: "text" as const, text: withPipedInput("", piped.text) }] : [])];
      if (request.skipped.length) process.stderr.write(tr("File non allegati (segreti, vietati dalle regole o non leggibili): {files}", "Files not attached (secret, denied by the rules or unreadable): {files}", { files: request.skipped.join(", ") }) + "\n");
    }
    if (attached) {
      const request = await fileTools!.withLaunchFiles(input, attached.files, harness, controller.signal);
      input = request.input;
      if (request.skipped.length) process.stderr.write(tr("File non allegati (segreti, vietati dalle regole o non leggibili): {files}", "Files not attached (secret, denied by the rules or unreadable): {files}", { files: request.skipped.join(", ") }) + "\n");
    }
    const startedAt = Date.now();
    await runTurn(deps, input, sink, controller.signal).catch((error: unknown) => {
      if (skillName === undefined) throw error;
      sink({ type: "error", message: errorText(error) });
    });
    if (!failed) {
      const { finishPrintedWork } = await import("./gobidgroup/print-end-of-work.js");
      await finishPrintedWork({ harness, prompt, startedAt, env, signal: controller.signal, write: line => process.stderr.write(line + "\n"),
        resume: async (steer) => {
          if (finalText) finalText += "\n\n";
          await runTurn({ ...harness.deps(confirm), promptOrigin: { kind: "system" } }, steer, sink, controller.signal);
          return !failed;
        } });
    }
    if (!args.json && finalText.trim()) process.stdout.write(finalText.trim() + "\n");
    if (args.json) process.stdout.write(JSON.stringify((await import("./core/print-result.js")).printResult(harness.session, seenNodes, !failed)) + "\n");
    if (failed) process.exitCode = 1;
    await finishOneShot(harness);
    return;
  }

  if (args.mode === "work") {
    const { WorkQueue } = await import("./gobidgroup/work-queue.js");
    const { createFreshAgentRunner } = await import("./gobidgroup/work-agent.js");
    const { runWorkLoop } = await import("./gobidgroup/work-runner.js");
    const { workQueueText, workReportText, workStateText } = await import("./tui/work-text.js");
    const { cliText: tr, useCliLanguage } = await import("./tui/cli-text.js");
    useCliLanguage();
    const queue = WorkQueue.open(harness.config.sessionDir, args.workScope ?? "default");
    if (args.workList) {
      queue.sweep();
      process.stdout.write(workQueueText(queue.items()) + "\n");
      return finishOneShot(harness);
    }
    const gate = args.workVerify;
    const controller = new AbortController();
    for (const stop of ["SIGINT", "SIGTERM"] as const) process.on(stop, () => controller.abort());
    const report = await runWorkLoop({
      queue,
      owner: `cli-${process.pid}`,
      runItem: createFreshAgentRunner(harness.deps(async () => yolo), {
        memoryScopeId: args.workScope ?? "default",
      }),
      ...(gate ? {
        verify: async () => {
          const { spawnSync } = await import("node:child_process");
          const done = spawnSync(gate, { cwd: harness.config.cwd, shell: true, encoding: "utf8" });
          const log = `${done.stdout ?? ""}${done.stderr ?? ""}`.trim();
          return { ok: done.status === 0, log: log || `exit ${done.status}` };
        },
      } : {}),
      onEvent: (event) => {
        if (args.json) { process.stdout.write(JSON.stringify(event) + "\n"); return; }
        if (event.type === "claimed") process.stdout.write(`> ${event.item.id} ${event.item.title}\n`);
        if (event.type === "gate") process.stdout.write(`  ${event.gate.ok ? tr("✓ verifica superata", "✓ check passed") : tr("× verifica non superata", "× check failed")}\n`);
        if (event.type === "settled") process.stdout.write(`  ${event.item.id} · ${workStateText(event.state)}\n`);
      },
    }, {
      ...(args.workMax ? { maxItems: args.workMax } : {}),
      ...(args.workMinutes ? { deadline: Date.now() + args.workMinutes * 60_000 } : {}),
      signal: controller.signal,
    });
    if (!args.json) {
      process.stdout.write(workReportText(report) + "\n");
    } else {
      process.stdout.write(JSON.stringify(report) + "\n");
    }
    if (report.blocked > 0) process.exitCode = 1;
    await finishOneShot(harness);
    return;
  }

  const { startRepl } = await import("./tui/repl.js");
  let currentHarness = harness;
  let initialWorkspace = true;
  for (;;) {
    const replacement = await startRepl({ harness: currentHarness, launch: args, resumePicker: initialWorkspace && args.resumePicker,
      ...(initialWorkspace && attached ? { draft: fileTools!.launchDraft(attached.files) } : {}),
      recoverQueue: initialWorkspace && !args.sessionId && !args.continueLast && !args.resumePicker && !args.name });
    if (!replacement) break;
    currentHarness = replacement; initialWorkspace = false;
  }
}

async function finishOneShot(harness: Pick<Harness, "host" | "dispose">): Promise<never> {
  await Promise.race([harness.host?.emit("session_shutdown", { reason: "other" }) ?? Promise.resolve(),
    new Promise(resolve => setTimeout(resolve, 2500).unref())]).catch(() => {});
  await (await import("./core/turn-traces.js")).flushTraces();
  (await import("./core/foreground-limit.js")).stopMovedCommands((await import("./core/background.js")).backgroundManager);
  try { harness.dispose?.(); } catch { }
  const code = typeof process.exitCode === "number" ? process.exitCode : 0;
  await new Promise<void>(resolve => process.stdout.write("", () => resolve()));
  process.exit(code);
}

main().catch(async (err) => {
  if (err instanceof CliCancelled) {
    process.stdout.write(`\n  ${err.message}\n\n`, () => process.exit(130));
    return;
  }
  const tr = await cliTranslator();
  if (err instanceof Error && ["ManagedPolicyError", "RunBudgetError"].includes(err.name)) {
    process.stderr.write(tr("Errore: {reason}", "Error: {reason}", { reason: err.message }) + "\n");
    process.exitCode = 2;
    return;
  }
  if (err instanceof CliArgumentError) {
    process.stderr.write(tr("Errore: {reason}", "Error: {reason}", { reason: (await import("./tui/cli-text.js")).cliArgumentText(err) }) + "\n");
    process.exitCode = err.exitCode;
    return;
  }
  if (err instanceof InvalidConfigError) {
    process.stderr.write(
      tr("Errore: {reason}", "Error: {reason}", { reason: err.message }) + "\n" +
      tr("Correggi o ripristina il file delle impostazioni, poi riapri Talos.", "Fix or restore the settings file, then open Talos again.") + "\n",
    );
    process.exitCode = 2;
    return;
  }
  const report = writeCrashReport(err, "main");
  process.stderr.write(tr("Talos si è chiuso per un errore imprevisto: {reason}", "Talos closed because of an unexpected error: {reason}", { reason: errorText(err) }) + "\n");
  if (report) process.stderr.write(tr("I dettagli per segnalarlo sono in {path}", "The details to report it are in {path}", { path: report }) + "\n");
  else if (err instanceof Error && err.stack) process.stderr.write(err.stack + "\n");
  process.exit(1);
});
