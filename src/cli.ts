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
  if (raw[0] === "update") {
    const { runTalosUpdateCommand } = await import("./tui/talos-update.js");
    const { updatePaint } = await import("./tui/update-prompt.js");
    process.exitCode = await runTalosUpdateCommand(process.env, text => process.stdout.write(text),
      { tty: Boolean(process.stdout.isTTY), paint: updatePaint(process.stdout) }, raw.slice(1));
    return;
  }
  if (raw[0] === "storage" && ["clean", "help", "--help", "-h"].includes(raw[1] ?? "")) {
    const { runStorageCommand } = await import("./core/storage-clean.js");
    process.exitCode = runStorageCommand(raw.slice(1), process.env, (text) => process.stdout.write(text + "\n"));
    return;
  }
  let args: ReturnType<typeof parseCliArgs>;
  try {
    args = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof CliArgumentError) {
      process.stderr.write(`errore: ${err.message}\nusa 'talos --help' per l'elenco completo\n`);
      process.exitCode = err.exitCode;
      return;
    }
    throw err;
  }
  if (args.help) {
    process.stdout.write(cliHelp() + "\n");
    return;
  }
  if (args.version) {
    process.stdout.write(`Talos ${TALOS_VERSION}\n`);
    return;
  }

  const { offerStartupUpdate } = await import("./tui/talos-update.js");
  const updateExitCode = args.initOnly ? null : await offerStartupUpdate(args, process.env);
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
  if (args.pluginDirs.length || args.pluginUrls.length) {
    const { sessionPluginDirs } = await import("./plugins/session-plugin-dirs.js");
    try {
      const prepared = await sessionPluginDirs(args.pluginDirs, args.pluginUrls, process.cwd(), env);
      if (prepared.value) env.TALOS_PLUGIN_DIRS = prepared.value;
      process.once("exit", prepared.cleanup);
    } catch (err) {
      process.stderr.write(`errore: ${(err as Error).message}\n`);
      process.exitCode = 2;
      return;
    }
  }
  if (args.vibeMode) env.TALOS_VIBE_MODE = args.vibeMode;
  if (args.yolo) env.TALOS_PERM_MODE = "bypassPermissions";
  if (args.dev) env.TALOS_NO_ONBOARDING = "1";
  if (args.advisor !== undefined) env.TALOS_ADVISOR_MODEL = args.advisor;
  if (args.excludeTools.length) {
    env.TALOS_EXCLUDE_TOOLS = [env.TALOS_EXCLUDE_TOOLS, ...args.excludeTools].filter(Boolean).join(",");
  }
  const proxy = proxyUrl(env);
  if (proxy) {
    env.HTTPS_PROXY = env.HTTPS_PROXY || proxy;
    env.HTTP_PROXY = env.HTTP_PROXY || proxy;
  }
  if (args.approve) env.TALOS_DEFAULT_TRUST = "trust";
  else if (args.noApprove) env.TALOS_DEFAULT_TRUST = "deny";

  if (args.mode === "doctor") {
    const { runDoctor, renderDoctorReport, doctorExitCode } = await import("./core/doctor.js");
    const { apiConnectivityCheck, withCheck } = await import("./core/doctor-connectivity.js");
    const base = runDoctor({ cwd: args.cwd, model: args.model, env });
    const report = withCheck(base, await apiConnectivityCheck({ model: args.model, env }));
    process.stdout.write((args.json ? JSON.stringify(report, null, 2) : renderDoctorReport(report)) + "\n");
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
      open: acpHarnessOpener({ env, yolo: args.yolo, ...(args.model ? { model: args.model } : {}), fsRoots: args.addDirs }),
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
  const harness = await bootstrap({
    clientMode: args.mode === "tui" ? "tui" : args.mode === "print" ? "print" : args.mode === "rpc" ? "rpc" : "sdk",
    cwd: args.cwd,
    fsRoots: args.addDirs,
    model: args.model,
    env,
    trustPrompt,
    sessionId: args.sessionId,
    continueLast: args.continueLast,
    sessionName: args.name,
  });

  if (args.advisor !== undefined && !advisorDisabled(env)) {
    const advisor = resolveAdvisorModel(args.advisor);
    const resolved = harness.providers.resolve(harness.config.model);
    const main = resolved?.modelId ?? harness.config.model;
    const fail = (message: string) => { process.stderr.write(`errore: ${message}\n`); harness.dispose?.(); process.exitCode = 2; };
    if (advisor === null && !/^(off|none)$/i.test(args.advisor.trim())) return fail(`advisor non valido: ${args.advisor} (usa opus, sonnet, fable, haiku, un id claude-* oppure off)`);
    if (advisor) {
      if (!resolved || !ADVISOR_PROVIDERS.includes(resolved.provider.id)) return fail(`l'advisor richiede un modello Anthropic (API o abbonamento Claude Code), non ${harness.config.model}`);
      if (!advisorSupportsMain(main)) return fail(`${main} non supporta l'advisor`);
      if (!canAdvise(advisor)) return fail(`${advisor} non puo' fare da advisor`);
      if (!advisorAccepted(main, advisor)) process.stderr.write(`attenzione: ${advisor} e' meno capace di ${main}: la sessione parte senza advisor\n`);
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
      process.stderr.write(`errore: ${result.reason ?? `flag non valido: ${flag.name}`}\n`);
      process.exitCode = 2;
      return;
    }
  }

  if (args.mode === "tui" || args.mode === "rpc") {
    void harness.refreshModels().catch(()=>{});
  }

  if (args.mode === "rpc") {
    const { startRpc } = await import("./rpc/server.js");
    const { createModelControl } = await import("./rpc/model-control.js");
    const { commandSourcesFrom } = await import("./rpc/slash-commands.js");
    startRpc(harness.deps(async () => args.yolo), { autoApprove: args.yolo, models: createModelControl(harness), commands: commandSourcesFrom(harness), extensionHost: harness.host,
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
            history: harness.session.history(), goal, signal });
        },
      } });
    await harness.host.emit("session_start", { reason: "startup" });
    return;
  }

  if (args.mode === "print") {
    const prompt = args.prompt || readStdin();
    if (!prompt) {
      process.stderr.write("nessun prompt fornito\n");
      process.exit(1);
    }
    const controller = new AbortController();
    let finalText = "";
    let failed = false;
    const sink = (event: AgentEvent) => {
      if (args.json) {
        process.stdout.write(JSON.stringify(event) + "\n");
      } else if (event.type === "text") {
        finalText += event.delta;
      } else if (event.type === "error") {
        process.stderr.write(`errore: ${event.message}\n`);
      }
      if (event.type === "error") failed = true;
    };
    const deps = harness.deps(async () => args.yolo);
    const { runTurn } = await import("./core/agent.js");
    await runTurn(deps, prompt, sink, controller.signal);
    if (!failed) {
      const { finishPrintedWork } = await import("./gobidgroup/print-end-of-work.js");
      await finishPrintedWork({ harness, prompt, env, signal: controller.signal, write: line => process.stderr.write(line + "\n"),
        resume: async (steer) => {
          if (finalText) finalText += "\n\n";
          await runTurn({ ...harness.deps(async () => args.yolo), promptOrigin: { kind: "system" } }, steer, sink, controller.signal);
          return !failed;
        } });
    }
    if (!args.json && finalText.trim()) process.stdout.write(finalText.trim() + "\n");
    if (failed) process.exitCode = 1;
    await finishOneShot(harness);
    return;
  }

  if (args.mode === "work") {
    const { WorkQueue, formatQueue } = await import("./gobidgroup/work-queue.js");
    const { createFreshAgentRunner } = await import("./gobidgroup/work-agent.js");
    const { runWorkLoop } = await import("./gobidgroup/work-runner.js");
    const queue = WorkQueue.open(harness.config.sessionDir, args.workScope ?? "default");
    if (args.workList) {
      queue.sweep();
      process.stdout.write(formatQueue(queue.items()) + "\n");
      return;
    }
    const gate = args.workVerify;
    const controller = new AbortController();
    process.on("SIGINT", () => controller.abort());
    const report = await runWorkLoop({
      queue,
      owner: `cli-${process.pid}`,
      runItem: createFreshAgentRunner(harness.deps(async () => args.yolo), {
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
        if (event.type === "gate") process.stdout.write(`  verifica: ${event.gate.ok ? "verde" : "ROSSA"}\n`);
        if (event.type === "settled") process.stdout.write(`  ${event.item.id} -> ${event.state}\n`);
      },
    }, {
      ...(args.workMax ? { maxItems: args.workMax } : {}),
      ...(args.workMinutes ? { deadline: Date.now() + args.workMinutes * 60_000 } : {}),
      signal: controller.signal,
    });
    if (!args.json) {
      process.stdout.write(
        `${report.why}: ${report.done} concluse, ${report.retried} da ritentare, ${report.blocked} bloccate `
        + `(${Math.round(report.ms / 1000)}s)\n`,
      );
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
    const replacement = await startRepl({ harness: currentHarness, resumePicker: initialWorkspace && args.resumePicker,
      recoverQueue: initialWorkspace && !args.sessionId && !args.continueLast && !args.resumePicker && !args.name });
    if (!replacement) break;
    currentHarness = replacement; initialWorkspace = false;
  }
}

async function finishOneShot(harness: Pick<Harness, "host" | "dispose">): Promise<never> {
  await Promise.race([harness.host?.emit("session_shutdown", { reason: "other" }) ?? Promise.resolve(),
    new Promise(resolve => setTimeout(resolve, 2500).unref())]).catch(() => {});
  try { harness.dispose?.(); } catch { }
  const code = typeof process.exitCode === "number" ? process.exitCode : 0;
  await new Promise<void>(resolve => process.stdout.write("", () => resolve()));
  process.exit(code);
}

main().catch((err) => {
  if (err instanceof CliCancelled) {
    process.stdout.write(`\n  ${err.message}\n\n`, () => process.exit(130));
    return;
  }
  if (err instanceof InvalidConfigError) {
    process.stderr.write(
      `errore: ${err.message}\n` +
      `Correggi o ripristina il file JSON, quindi riavvia Talos. Il login non è stato avviato.\n`,
    );
    process.exitCode = 2;
    return;
  }
  const report = writeCrashReport(err, "main");
  process.stderr.write(`fatale: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  if (report) process.stderr.write(`diagnostica: ${report}\n`);
  process.exit(1);
});
