import { release } from "node:os";
import { basename } from "node:path";
import type { FolderReference } from "./folder-references.js";
import type { ExecutionTarget } from "./execution-target.js";

const MODEL_LINE = "- Model: ";

export function withModelName(system: string, model: string): string {
  return system.replace(/^(# Environment\n- Model: ).*$/m, (_, lead: string) => lead + model);
}

export function environmentBlock(options: {
  readonly cwd: string;
  readonly model?: string;
  readonly roots?: readonly string[];
  readonly references?: readonly FolderReference[];
  readonly target?: ExecutionTarget;
  readonly localShell: string;
  readonly now?: Date;
  readonly scratchpad?: string | null;
}): string {
  const now = options.now ?? new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const target = options.target ?? { kind: "local" as const, platform: process.platform === "win32" ? "windows" as const : process.platform === "darwin" ? "macos" as const : "linux" as const };
  const platform = target.kind === "wsl" ? `Linux (WSL, ${target.distro})`
    : target.kind === "ssh" ? `${target.platform} via SSH (${target.host})`
    : target.kind === "container" ? `Linux (container ${target.containerId})`
    : process.platform === "win32" ? `Windows ${release()}` : process.platform === "darwin" ? `macOS (Darwin ${release()})` : `Linux ${release()}`;
  const name = basename(options.localShell).replace(/\.exe$/i, "").toLowerCase();
  const shell = target.kind !== "local" ? "the shell of the execution target"
    : name === "bash" && process.platform === "win32" ? "bash (Git Bash: POSIX syntax)" : name;
  const extraRoots = (options.roots ?? []).filter(root => root !== options.cwd);
  return [
    "# Environment",
    ...(options.model ? [MODEL_LINE + options.model] : []),
    `- Working directory: ${options.cwd}`,
    "  Shell commands and relative paths start here. A cd carries over to the next commands of this",
    "  session while it stays inside the authorized folders; background commands do not move it.",
    ...(extraRoots.length ? [`- Other authorized folders: ${extraRoots.join(", ")}`] : []),
    ...(options.references?.length ? ["- Reference folders the user named. When a request mentions one or matches its description, look there:",
      ...options.references.map(({ path, name, description }) => `  - ${name}: ${path}${description ? ` (${description})` : ""}`)] : []),
    `- Platform: ${platform}`,
    `- Default shell of the bash tool: ${shell}`,
    `- Today's date: ${date}`,
    ...(options.scratchpad ? [`- Scratchpad: ${options.scratchpad}`,
      "  Use it instead of /tmp for temporary files of this session, without asking. It is deleted with the",
      "  conversation and the system may clear it on restart: move into the project anything worth keeping."] : []),
  ].join("\n");
}
