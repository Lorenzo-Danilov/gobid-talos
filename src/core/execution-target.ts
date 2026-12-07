export type ExecutionTargetKind = "local" | "wsl" | "ssh" | "container";
export type ExecutionPlatform = "windows" | "macos" | "linux";

export interface LocalExecutionTarget {
  readonly kind: "local";
  readonly platform: ExecutionPlatform;
}

export interface WslExecutionTarget {
  readonly kind: "wsl";
  readonly distro: string;
  readonly platform: "linux";
}

export interface SshExecutionTarget {
  readonly kind: "ssh";
  readonly host: string;
  readonly platform: ExecutionPlatform;
}

export interface ContainerExecutionTarget {
  readonly kind: "container";
  readonly containerId: string;
  readonly platform: "linux";
  readonly parent: LocalExecutionTarget | WslExecutionTarget | SshExecutionTarget;
}

export type ExecutionTarget =
  | LocalExecutionTarget
  | WslExecutionTarget
  | SshExecutionTarget
  | ContainerExecutionTarget;

export interface ExecutionCapabilities {
  readonly platform: ExecutionPlatform;
  readonly arch: string;
  readonly caseSensitive: boolean;
  readonly home: string;
  readonly shell: string;
  readonly pathSeparator: "/" | "\\";
  readonly node?: string;
  readonly bun?: string;
  readonly git?: string;
  readonly terminal?: boolean;
  readonly agentHostRuntimeReady?: boolean;
}

function currentPlatform(platform: NodeJS.Platform = process.platform): ExecutionPlatform {
  if (platform === "win32") return "windows";
  if (platform === "darwin") return "macos";
  return "linux";
}

function safeId(value: unknown, label: string): string {
  const id = String(value ?? "").trim();
  if (!id || id.length > 160 || !/^[A-Za-z0-9._@+-]+$/.test(id)) {
    throw new Error(`${label} non valido`);
  }
  return id;
}

export function localExecutionTarget(platform: NodeJS.Platform = process.platform): LocalExecutionTarget {
  return Object.freeze({ kind: "local", platform: currentPlatform(platform) });
}

export function normalizeExecutionTarget(
  value: unknown,
  platform: NodeJS.Platform = process.platform,
): ExecutionTarget {
  if (!value || typeof value !== "object") return localExecutionTarget(platform);
  const row = value as Record<string, unknown>;
  const kind = String(row["kind"] ?? "local").toLowerCase();
  if (kind === "wsl") {
    return Object.freeze({ kind: "wsl", distro: safeId(row["distro"], "distribuzione WSL"), platform: "linux" });
  }
  if (kind === "ssh") {
    const remotePlatform = String(row["platform"] ?? "linux").toLowerCase();
    const resolvedPlatform: ExecutionPlatform = remotePlatform === "windows" || remotePlatform === "macos"
      ? remotePlatform
      : "linux";
    return Object.freeze({ kind: "ssh", host: safeId(row["host"], "host SSH"), platform: resolvedPlatform });
  }
  if (kind === "container") {
    const parent = normalizeExecutionTarget(row["parent"], platform);
    if (parent.kind === "container") throw new Error("un container non puo' contenere un altro target container");
    return Object.freeze({
      kind: "container",
      containerId: safeId(row["containerId"], "container"),
      platform: "linux",
      parent,
    });
  }
  return localExecutionTarget(platform);
}

export function executionTargetKey(target: ExecutionTarget): string {
  if (target.kind === "local") return `local:${target.platform}`;
  if (target.kind === "wsl") return `wsl:${target.distro.toLowerCase()}`;
  if (target.kind === "ssh") return `ssh:${target.host.toLowerCase()}`;
  return `container:${executionTargetKey(target.parent)}:${target.containerId}`;
}

export function executionPathKey(target: ExecutionTarget, path: string): string {
  const clean = String(path ?? "").replace(/[\\/]+$/, "");
  const caseSensitive = target.kind === "wsl" || target.kind === "container" || target.platform !== "windows";
  return caseSensitive ? clean : clean.toLowerCase();
}

export function workspaceUri(target: ExecutionTarget, path: string): string {
  const encodedPath = String(path ?? "").replace(/\\/g, "/").split("/").map(encodeURIComponent).join("/");
  if (target.kind === "local") return `file://${encodedPath.startsWith("/") ? "" : "/"}${encodedPath}`;
  if (target.kind === "wsl") return `talos-wsl://${encodeURIComponent(target.distro)}/${encodedPath.replace(/^\/+/, "")}`;
  if (target.kind === "ssh") return `talos-ssh://${encodeURIComponent(target.host)}/${encodedPath.replace(/^\/+/, "")}`;
  return `talos-container://${encodeURIComponent(target.containerId)}/${encodedPath.replace(/^\/+/, "")}`;
}
