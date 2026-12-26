import { randomUUID } from "node:crypto";
import { loadAgentTypes } from "../core/agent-types.js";
import type { Harness } from "../core/bootstrap.js";
import { redactToolResult } from "../core/secrets.js";
import { listSessions, Session } from "../core/session.js";
import { invokeToolCall } from "../core/tool-executor.js";
import { sessionAgentTypes } from "../plugins/mod-agent-types.js";
import type { MentionSources, ResourceReader } from "./mention-sources.js";
import type { McpResource } from "./source-suggestions.js";

const runtimes = (harness: Harness) => [harness.mcp, harness.plugins?.mcp].filter((runtime): runtime is NonNullable<typeof runtime> => !!runtime);

export function harnessMentions(harness: Harness): MentionSources {
  return {
    agents: () => sessionAgentTypes({ tools: harness.tools, sessionId: harness.session.id }, loadAgentTypes(harness.config.cwd, harness.env)),
    chats: () => listSessions(harness.config.sessionDir).filter(chat => chat.id !== harness.session.id).map(chat => ({ id: chat.id, name: chat.name ?? chat.preview })),
    servers: () => runtimes(harness).flatMap(runtime => Object.keys(runtime.configurations()).filter(name => runtime.connected(name))),
    readChat: id => Session.load(harness.config.sessionDir, id).nodeChain().map(node => node.message),
    redact: text => redactToolResult({ cwd: harness.config.cwd, env: harness.env, fsRoots: harness.fsRoots }, { type: "tool_result", callId: "chat-mention", output: text, isError: false }).output,
  };
}

export function harnessResourceReader(harness: Harness, signal: AbortSignal): ResourceReader {
  return async (server, uri) => {
    const ctx = harness.host.currentContext().createToolContext?.(signal);
    if (!ctx) return { output: "", isError: true };
    return invokeToolCall({ type: "tool_call", id: "resource-mention-" + randomUUID(), name: "mcp_read_resource", input: { server, uri } }, ctx);
  };
}

export async function harnessResources(harness: Harness, server: string): Promise<readonly McpResource[]> {
  const runtime = runtimes(harness).find(candidate => candidate.connected(server));
  if (!runtime) return [];
  return (await runtime.catalog(server, "resources", AbortSignal.timeout(5000))).flatMap(item => typeof item["uri"] === "string" ? [{ uri: item["uri"], name: typeof item["name"] === "string" ? item["name"] : "" }] : []);
}
