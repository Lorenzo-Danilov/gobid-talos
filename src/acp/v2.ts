export const ACP_PLAN_ID = "talos-plan";

type Update = Readonly<Record<string, unknown>>;

export function isV2Request(params: Readonly<Record<string, unknown>> | undefined): boolean {
  const version = params?.["protocolVersion"];
  return typeof version === "number" && version >= 2;
}

export function supportsFormElicitation(params: Readonly<Record<string, unknown>> | undefined): boolean {
  const declared = (value: unknown): boolean => {
    const elicitation = value && typeof value === "object" ? (value as Update)["elicitation"] : undefined;
    return Boolean(elicitation && typeof elicitation === "object" && (elicitation as Update)["form"] != null);
  };
  return declared(params?.["capabilities"]) || declared(params?.["clientCapabilities"]);
}

export function wantsPromptSuggestions(params: Readonly<Record<string, unknown>> | undefined): boolean {
  const declared = (value: unknown): boolean => {
    const session = value && typeof value === "object" ? (value as Update)["session"] : undefined;
    return Boolean(session && typeof session === "object" && (session as Update)["promptSuggestions"] != null);
  };
  return declared(params?.["capabilities"]) || declared(params?.["clientCapabilities"]);
}

export function v2ConfigOptions(options: readonly { readonly id?: unknown }[]): readonly Update[] {
  return options.map(({ id, ...rest }) => ({ configId: id, ...rest }));
}

export function v2AuthMethods(methods: readonly AcpAuthMethod[]): readonly Update[] {
  return methods.map((method) => ({
    type: method.type,
    methodId: method.id,
    name: method.name,
    ...(method.description ? { description: method.description } : {}),
    ...(method.args?.length ? { args: method.args } : {}),
    ...(method.env && Object.keys(method.env).length ? { env: Object.entries(method.env).map(([name, value]) => ({ name, value })) } : {}),
  }));
}

export function v1AuthMethods(methods: readonly AcpAuthMethod[]): readonly Update[] {
  return methods.map((method) => ({
    id: method.id,
    name: method.name,
    type: method.type,
    ...(method.description ? { description: method.description } : {}),
    ...(method.args?.length ? { args: method.args } : {}),
    ...(method.env && Object.keys(method.env).length ? { env: method.env } : {}),
  }));
}

export interface AcpAuthMethod {
  readonly id: string;
  readonly name: string;
  readonly type: "terminal" | "agent";
  readonly description?: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
}

export class AcpV2Translator {
  private segment = 0;
  private lastKind: string | null = null;

  constructor(private readonly prefix: string) {}

  newTurn(): void {
    this.segment += 1;
    this.lastKind = null;
  }

  translate(update: Update, replay = false): Update | null {
    const kind = String(update["sessionUpdate"] ?? "");
    switch (kind) {
      case "agent_message_chunk":
      case "agent_thought_chunk": {
        if (replay) {
          const messageId = String(update["messageId"] ?? this.nextMessageId(kind));
          return { sessionUpdate: kind === "agent_message_chunk" ? "agent_message" : "agent_thought", messageId, content: [update["content"]] };
        }
        return { ...update, messageId: this.messageId(kind) };
      }
      case "user_message_chunk":
        return { sessionUpdate: "user_message", messageId: String(update["messageId"] ?? this.nextMessageId(kind)), content: [update["content"]] };
      case "tool_call":
        this.breakSegment();
        return mapDiffs({ ...update, sessionUpdate: "tool_call_update" }, v2Diff);
      case "tool_call_update":
        this.breakSegment();
        return mapDiffs(update, v2Diff);
      case "tool_call_content_chunk": {
        this.breakSegment();
        const { _tail: _ignored, ...chunk } = update;
        return chunk;
      }
      case "plan": {
        const entries = Array.isArray(update["entries"]) ? update["entries"] : [];
        return entries.length
          ? { sessionUpdate: "plan_update", plan: { type: "items", planId: ACP_PLAN_ID, entries } }
          : { sessionUpdate: "plan_removed", planId: ACP_PLAN_ID };
      }
      case "current_mode_update":
        return null;
      case "config_option_update":
        return { ...update, configOptions: v2ConfigOptions(Array.isArray(update["configOptions"]) ? update["configOptions"] : []) };
      case "available_commands_update": {
        const commands = Array.isArray(update["availableCommands"]) ? update["availableCommands"] as Update[] : [];
        return {
          ...update,
          availableCommands: commands.map((command) => {
            const input = command["input"] as { hint?: unknown } | undefined;
            return input && typeof input.hint === "string" ? { ...command, input: { type: "text", hint: input.hint } } : command;
          }),
        };
      }
      default:
        return update;
    }
  }

  private messageId(kind: string): string {
    if (this.lastKind !== kind) {
      this.segment += 1;
      this.lastKind = kind;
    }
    return `${this.prefix}-${kind === "agent_thought_chunk" ? "t" : "m"}${this.segment}`;
  }

  private nextMessageId(kind: string): string {
    this.segment += 1;
    return `${this.prefix}-${kind.startsWith("user") ? "u" : "m"}${this.segment}`;
  }

  private breakSegment(): void {
    this.lastKind = null;
  }
}

function mapDiffs(update: Update, convert: (diff: Update) => Update): Update {
  const content = update["content"];
  if (!Array.isArray(content) || !content.some((entry) => (entry as Update | null)?.["type"] === "diff")) return update;
  return { ...update, content: content.map((entry) => (entry as Update | null)?.["type"] === "diff" ? convert(entry as Update) : entry) };
}

function v1Diff(diff: Update): Update {
  const { operation: _operation, patch: _patch, ...rest } = diff;
  return rest;
}

function v2Diff(diff: Update): Update {
  const { operation, patch, path, ...rest } = diff;
  if (!patch || typeof path !== "string") return { path, ...rest };
  return { type: "diff", changes: [{ operation: typeof operation === "string" ? operation : "modify", path }], patch };
}

export function v1Update(update: Update): Update | null {
  const kind = update["sessionUpdate"];
  if (kind === "state_update") return null;
  if (kind === "tool_call_content_chunk") {
    return {
      sessionUpdate: "tool_call_update",
      toolCallId: update["toolCallId"],
      status: "in_progress",
      content: [{ type: "content", content: { type: "text", text: String(update["_tail"] ?? "") } }],
    };
  }
  if (kind !== "tool_call" && kind !== "tool_call_update") return update;
  const legacy = mapDiffs(update, v1Diff);
  return legacy["status"] === "cancelled" ? { ...legacy, status: "failed" } : legacy;
}

export function v2PermissionParams(sessionId: string, toolCall: Update, options: readonly Update[]): Update {
  return {
    sessionId,
    title: String(toolCall["title"] ?? ""),
    subject: { type: "tool_call", toolCall },
    options,
  };
}
