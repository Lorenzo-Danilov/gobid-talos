import { createInterface } from "node:readline";

export interface ServedTool { readonly name: string; readonly description: string; readonly inputSchema: Readonly<Record<string, unknown>> }

interface McpRequest { readonly id?: string | number; readonly method?: string; readonly params?: Readonly<Record<string, unknown>> }

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export async function serve(work: (input: never) => unknown, { name, description, inputSchema }: ServedTool): Promise<void> {
  console.log = console.error;
  const call = async (input: unknown): Promise<Readonly<Record<string, unknown>>> => {
    try {
      const value = await work(input as never);
      return { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) ?? "" }] };
    } catch (error) { return { content: [{ type: "text", text: `${name} non e' riuscito: ${error instanceof Error ? error.message : String(error)}` }], isError: true }; }
  };
  const answer = async ({ method, params = {} }: McpRequest): Promise<Readonly<Record<string, unknown>> | undefined> => {
    const wanted = params["protocolVersion"];
    if (method === "initialize") return { protocolVersion: PROTOCOLS.find(known => known === wanted) ?? PROTOCOLS[0], capabilities: { tools: {} }, serverInfo: { name, version: "1" } };
    if (method === "ping") return {};
    if (method === "tools/list") return { tools: [{ name, description, inputSchema }] };
    return method === "tools/call" && params["name"] === name ? call(params["arguments"] ?? {}) : undefined;
  };
  const reply = async (line: string): Promise<void> => {
    let request: McpRequest;
    try { request = JSON.parse(line) as McpRequest; } catch { return; }
    if (request?.id === undefined || !request.method) return;
    const result = await answer(request);
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, ...(result ? { result } : { error: { code: -32601, message: "metodo o strumento sconosciuto" } }) }) + "\n");
  };
  const pending: Promise<void>[] = [];
  for await (const line of createInterface({ input: process.stdin })) pending.push(reply(line));
  await Promise.all(pending);
}
