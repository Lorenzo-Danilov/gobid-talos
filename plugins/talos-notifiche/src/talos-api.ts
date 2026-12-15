export interface TalosUI {
  select<T>(title: string, options: { label: string; value: T }[]): Promise<T | null | undefined>;
  notify(message: string, level?: "info" | "warning" | "error"): void;
}

export interface TalosContext {
  cwd: string;
  readonly hasUI: boolean;
  readonly ui: TalosUI;
}

export interface LifecycleEvent {
  event: string;
  data: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface ToolCallEvent {
  toolName: string;
  input: unknown;
  signal?: AbortSignal;
}

export interface CommandOptions {
  mode?: "local";
  description: string;
  argumentHint?: string;
  handler(args: string, ctx: TalosContext): Promise<string | undefined>;
}

export interface TalosApi {
  on(event: "lifecycle", handler: (e: LifecycleEvent, ctx: TalosContext) => unknown): void;
  on(event: "tool_call", handler: (e: ToolCallEvent, ctx: TalosContext) => unknown): void;
  registerCommand(name: string, options: CommandOptions): void;
}
