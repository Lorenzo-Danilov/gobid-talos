#!/usr/bin/env node
import { daemonCliRequest, enableNodeCompileCache, fastCliRequest } from "./core/cli-entry.js";
import { holdResumeToken } from "./core/resume-token.js";
import { paintInstantFrame } from "./tui/instant-frame.js";

holdResumeToken(process.env);

const request = fastCliRequest(process.argv.slice(2));
const daemonRequest = daemonCliRequest(process.argv.slice(2));
if (request === "version") {
  const { TALOS_VERSION } = await import("./core/version.js");
  process.stdout.write(`Talos ${TALOS_VERSION}\n`);
} else if (request === "help") {
  const [{ cliHelp }, { cliLanguage }] = await Promise.all([import("./core/cli-help.js"), import("./tui/cli-language.js")]);
  process.stdout.write(cliHelp(cliLanguage(process.env)) + "\n");
} else if (process.argv[2] === "completion") {
  const [{ runCompletionCommand }, { cliLanguage }] = await Promise.all([import("./core/shell-completion.js"), import("./tui/cli-language.js")]);
  process.exitCode = runCompletionCommand(process.argv.slice(3), cliLanguage(process.env), text => process.stdout.write(text));
} else if (daemonRequest === "agent-daemon") {
  const [{ runAgentDaemonMain }, { TALOS_VERSION }] = await Promise.all([import("./daemon/main.js"), import("./core/version.js")]);
  await runAgentDaemonMain(process.env, TALOS_VERSION);
} else if (daemonRequest === "thin") {
  const [{ runThinClient }, { TALOS_VERSION }] = await Promise.all([import("./thin/client.js"), import("./core/version.js")]);
  process.exit(await runThinClient({ version: TALOS_VERSION, argv: process.argv.slice(2), env: process.env }));
} else {
  if (paintInstantFrame()) await new Promise<void>(resolve => setImmediate(resolve));
  enableNodeCompileCache();
  await import("./cli.js");
}
