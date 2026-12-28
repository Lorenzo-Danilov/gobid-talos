import { randomUUID } from "node:crypto";
import type { JsonSchema } from "../mcp/protocol.js";
import type { Tool } from "../core/types.js";
import { recordOrEmpty } from "../core/values.js";
import type { ToolGuardHost } from "./tool-guard.js";

export type RpcProgramToolEvent = { readonly type: "program_tool_request"; readonly requestId: string; readonly name: string; readonly input: Readonly<Record<string, unknown>> };
interface ProgramTool { readonly name: string; readonly description: string; readonly inputSchema: Record<string, unknown> }
type Outcome = { readonly output: string; readonly isError?: true };

const BUNDLE = "rpc-program-tools", NAME = /^[a-zA-Z][\w-]{0,63}$/, MAX_TOOLS = 64, MAX_DESCRIPTION = 2000;

function toolOf(raw: unknown): ProgramTool {
  const item = recordOrEmpty(raw), name = item["name"], description = item["description"], schema = recordOrEmpty(item["inputSchema"]);
  if (typeof name !== "string" || !NAME.test(name)) throw new Error(`nome di strumento non valido: ${String(name)}`);
  if (typeof description !== "string" || !description.trim()) throw new Error(`manca la descrizione dello strumento ${name}`);
  if (schema["type"] !== "object") throw new Error(`lo schema dello strumento ${name} deve avere type object`);
  return { name, description: description.trim().slice(0, MAX_DESCRIPTION), inputSchema: schema };
}

export class RpcProgramTools {
  private readonly pending = new Map<string, (outcome: Outcome) => void>();
  private tools: readonly ProgramTool[] = [];

  constructor(private readonly host: ToolGuardHost | undefined, private readonly taken: (name: string) => boolean, private readonly emit: (event: RpcProgramToolEvent) => void) {}

  async set(raw: unknown): Promise<readonly string[]> {
    if (!this.host) throw new Error("strumenti del programma non disponibili in questa sessione");
    if (!Array.isArray(raw) || raw.length > MAX_TOOLS) throw new Error(`tools deve essere un elenco di al massimo ${MAX_TOOLS} strumenti`);
    const tools = raw.map(toolOf), names = tools.map(tool => tool.name), own = new Set(this.tools.map(tool => tool.name));
    const repeated = names.find((name, index) => names.indexOf(name) !== index || !own.has(name) && this.taken(name));
    if (repeated) throw new Error(`lo strumento ${repeated} esiste gia'`);
    await this.host.setBundle(BUNDLE, tools.length ? api => { for (const tool of tools) api.registerTool(this.toolFor(tool)); } : null);
    this.tools = tools;
    return names;
  }

  instructions(): string {
    return this.tools.length ? `\n\n[STRUMENTI_APPLICAZIONE]\nL'applicazione che usa Talos offre questi strumenti: ${this.tools.map(tool => `${tool.name} (${tool.description.replace(/\s+/g, " ").slice(0, 200)})`).join("; ")}.` : "";
  }

  answer(requestId: unknown, output: unknown, isError: boolean): boolean {
    const settle = typeof requestId === "string" ? this.pending.get(requestId) : undefined;
    settle?.({ output: typeof output === "string" ? output : JSON.stringify(output) ?? "", ...(isError ? { isError: true as const } : {}) });
    return settle !== undefined;
  }

  cancelAll(): void {
    for (const settle of [...this.pending.values()]) settle({ output: "L'applicazione che offre lo strumento si e' scollegata", isError: true });
  }

  private toolFor({ name, description, inputSchema }: ProgramTool): Tool {
    return { name, description, schema: inputSchema as unknown as JsonSchema, handler: (input, ctx) => this.ask(name, input, ctx.signal) };
  }

  private ask(name: string, input: Readonly<Record<string, unknown>>, signal: AbortSignal): Promise<Outcome> {
    if (signal.aborted) return Promise.resolve({ output: "interrotto", isError: true });
    const requestId = `program-${randomUUID()}`;
    return new Promise(resolve => {
      const settle = (outcome: Outcome): void => { signal.removeEventListener("abort", interrupted); this.pending.delete(requestId); resolve(outcome); };
      const interrupted = (): void => settle({ output: "interrotto", isError: true });
      signal.addEventListener("abort", interrupted, { once: true });
      this.pending.set(requestId, settle);
      this.emit({ type: "program_tool_request", requestId, name, input });
    });
  }
}
