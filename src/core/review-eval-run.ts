import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { ExtensionHost } from "../extensions/loader.js";
import { builtinTools } from "../tools/builtin.js";
import { ToolRegistry } from "../tools/registry.js";
import { runTurn, type AgentDeps } from "./agent.js";
import type { CommandRunner } from "./pr-target.js";
import type { ReviewGuide } from "./code-review.js";
import { evaluationPrompt, parseFindings, reviewFilesIn, type ReviewCase, type ReviewFinding } from "./review-eval.js";
import { Session } from "./session.js";

const run = promisify(execFile);
const READ_TOOLS = new Set(["read_file", "grep", "glob", "list_dir"]);
const REVIEW_MINUTES = 20, MAX_TURNS = 60;
export type ReviewBase = Pick<AgentDeps, "provider" | "config">;

async function snapshot(commit: string, cwd: string, folder: string, archive: string, command: CommandRunner): Promise<void> {
  await command("git", ["archive", "--format=tar", "-o", archive, commit], cwd);
  await run("tar", ["-xf", archive, "-C", folder], { timeout: 120_000, windowsHide: true });
  const paths = (await command("git", ["ls-tree", "-r", "-z", "--name-only", commit], cwd)).split("\0").filter(Boolean);
  for (const path of [archive, ...reviewFilesIn(paths, folder)]) rmSync(path, { force: true });
}

export async function runReviewCase(test: ReviewCase, guides: readonly ReviewGuide[], base: ReviewBase, cwd: string, command: CommandRunner, signal: AbortSignal): Promise<readonly ReviewFinding[]> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "talos-review-eval-"))), workspace = join(root, "workspace"), sessionDir = join(root, "sessions"), configDir = join(root, "config");
  for (const path of [workspace, sessionDir, configDir]) mkdirSync(path, { mode: 0o700 });
  try {
    await snapshot(test.commit, cwd, workspace, join(root, "snapshot.tar"), command);
    const kept = Object.fromEntries(Object.entries(process.env).filter(([key]) => ["PATH", "LANG", "LC_ALL", "SystemRoot", "WINDIR"].includes(key)));
    const env = { ...kept, HOME: root, TALOS_CONFIG_DIR: configDir, TALOS_SESSION_DIR: sessionDir, TALOS_NO_GLOBAL_CONFIG: "1" };
    const tools = new ToolRegistry();
    for (const tool of builtinTools) if (READ_TOOLS.has(tool.name)) tools.register(tool);
    let text = "", stopped = "";
    await runTurn({ provider: base.provider, tools, session: Session.create(sessionDir), host: new ExtensionHost(tools, workspace), env, fsRoots: [workspace], projectTrusted: false, maxTurns: MAX_TURNS,
      config: { ...base.config, cwd: workspace, sessionDir, memoryDir: join(root, "memory"), fusion: undefined, system: "Sei un revisore di codice. Hai solo strumenti di lettura sulla cartella corrente." },
      confirm: async () => false, guardToolCall: call => { if (!READ_TOOLS.has(call.name)) throw new Error("Strumento non consentito nella prova: " + call.name); },
    }, evaluationPrompt(test, guides), event => {
      if (event.type === "text") text += event.delta;
      if (event.type === "turn_end" && event.stopReason !== "end" && event.stopReason !== "tool_use") stopped = event.stopReason;
    }, AbortSignal.any([signal, AbortSignal.timeout(REVIEW_MINUTES * 60_000)]));
    signal.throwIfAborted();
    if (stopped) throw new Error("review interrotta: " + stopped);
    return parseFindings(text);
  } finally { rmSync(root, { recursive: true, force: true }); }
}
