#!/usr/bin/env node
import { enableNodeCompileCache, fastCliRequest } from "./core/cli-entry.js";

const request = fastCliRequest(process.argv.slice(2));
if (request === "version") {
  const { TALOS_VERSION } = await import("./core/version.js");
  process.stdout.write(`Talos ${TALOS_VERSION}\n`);
} else if (request === "help") {
  const { cliHelp } = await import("./core/cli-help.js");
  process.stdout.write(cliHelp() + "\n");
} else {
  enableNodeCompileCache();
  await import("./cli.js");
}
