export interface EditorFileAccess {
  readonly read: boolean;
  readonly write: boolean;
}

export interface EditorCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly cwd: string;
  readonly callId?: string;
}

export interface EditorExit {
  readonly exitCode: number | null;
  readonly signal: string | null;
}

export interface EditorTerminal {
  readonly exited: Promise<EditorExit>;
  output(): Promise<{ readonly text: string; readonly truncated: boolean }>;
  kill(): Promise<void>;
  release(): Promise<void>;
}

export interface EditorHost {
  fileAccess(): EditorFileAccess;
  hasTerminal(): boolean;
  readTextFile(path: string, signal: AbortSignal): Promise<string>;
  writeTextFile(path: string, content: string, signal: AbortSignal): Promise<void>;
  startCommand(command: EditorCommand, signal: AbortSignal): Promise<EditorTerminal>;
}

export function editorFeatureEnabled(env: NodeJS.ProcessEnv | undefined, name: "TALOS_ACP_EDITOR_FILES" | "TALOS_ACP_EDITOR_TERMINAL"): boolean {
  return !/^(0|off|false|no)$/i.test(((env ?? process.env)[name] ?? "").trim());
}

export class EditorUnsupportedError extends Error {}
