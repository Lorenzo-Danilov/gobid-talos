import { TalosError } from "./client.js";

export interface EnterpriseOptions { readonly url?: string; readonly token?: string; readonly timeoutMs?: number }
export interface OperationInfo { readonly name: string; readonly write: boolean; readonly about: string; readonly fields: Readonly<Record<string, string>> }
export interface MemoryNode { readonly id: string; readonly kind: string; readonly label: string; readonly text: string; readonly group?: number; readonly at?: number }
export interface MemoryEdge { readonly from: string; readonly to: string; readonly kind: string; readonly weight?: number }
export interface MemoryGraph { readonly nodes: readonly MemoryNode[]; readonly edges: readonly MemoryEdge[]; readonly groups: readonly { readonly id: number; readonly label: string }[] }
export interface MemoryEvent { readonly id: string; readonly type: string; readonly domain: string; readonly subject: string; readonly summary: string; readonly body: string; readonly links: readonly { readonly rel: string; readonly target: string }[]; readonly at: number }
export interface FollowOptions { readonly after?: string; readonly signal?: AbortSignal }

type Page = MemoryGraph & { readonly next?: number };
const LOCAL = ["127.0.0.1", "localhost", "[::1]"], RETRY_MS = 1000;

export class Enterprise {
  private readonly base: string;
  private readonly token: string;
  private readonly timeoutMs: number;

  constructor({ url = "http://127.0.0.1:8787", token = process.env["TALOS_BACKEND_MANAGE_TOKEN"], timeoutMs = 120_000 }: EnterpriseOptions = {}) {
    const address = new URL(url);
    if (address.protocol !== "https:" && !(address.protocol === "http:" && LOCAL.includes(address.hostname))) throw new TalosError("Fuori da questo computer serve un indirizzo https", "INSECURE");
    if (!token) throw new TalosError("Manca il token: passa token o imposta TALOS_BACKEND_MANAGE_TOKEN", "TOKEN");
    this.base = address.href.replace(/\/+$/, "") + "/api/admin";
    this.token = token;
    this.timeoutMs = timeoutMs;
  }

  async operations(): Promise<readonly OperationInfo[]> {
    return (await this.send<{ readonly operations: readonly OperationInfo[] }>("/operations")).operations;
  }

  async call<T = Readonly<Record<string, unknown>>>(operation: string, fields: Readonly<Record<string, unknown>> = {}): Promise<T> {
    return (await this.send<{ readonly result: T }>("/operations", { ...fields, operation })).result;
  }

  async graph(project: string, chat?: string): Promise<MemoryGraph> {
    const nodes: MemoryNode[] = [], edges: MemoryEdge[] = [], groups = new Map<number, string>();
    for (let offset: number | undefined = 0; offset !== undefined;) {
      const page: Page = await this.call<Page>("memory.graph", { project, ...(chat === undefined ? {} : { chat }), offset, limit: 1000 });
      nodes.push(...page.nodes);
      edges.push(...page.edges);
      for (const { id, label } of page.groups) groups.set(id, label);
      offset = page.next;
    }
    return { nodes, edges, groups: [...groups].map(([id, label]) => ({ id, label })) };
  }

  async *follow(project: string, chat: string, { after, signal }: FollowOptions = {}): AsyncGenerator<MemoryEvent, void, void> {
    let last = after;
    while (!signal?.aborted) {
      try {
        for await (const event of this.stream(project, chat, last, signal)) { last = event.id; yield event; }
      } catch (error) {
        if (signal?.aborted) return;
        if (error instanceof TalosError) throw error;
      }
      await new Promise(resolve => setTimeout(resolve, RETRY_MS));
    }
  }

  private async *stream(project: string, chat: string, after: string | undefined, signal: AbortSignal | undefined): AsyncGenerator<MemoryEvent, void, void> {
    const query = new URLSearchParams({ project, chat, ...(after === undefined ? {} : { after }) });
    const response = await fetch(`${this.base}/memory/stream?${query}`, { headers: this.headers(), redirect: "error", ...(signal ? { signal } : {}) });
    if (!response.ok || !response.body) throw await this.problem(response);
    const decoder = new TextDecoder();
    let text = "";
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      const blocks = (text + decoder.decode(chunk, { stream: true })).split("\n\n");
      text = blocks.pop() ?? "";
      for (const block of blocks) {
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (!data) continue;
        if (/^event: problem$/m.test(block)) throw new TalosError((JSON.parse(data) as { readonly error: string }).error, "STREAM");
        yield JSON.parse(data) as MemoryEvent;
      }
    }
  }

  private headers(): Readonly<Record<string, string>> { return { authorization: `Bearer ${this.token}`, "content-type": "application/json" }; }

  private async send<T>(path: string, body?: Readonly<Record<string, unknown>>): Promise<T> {
    let response: Response;
    try { response = await fetch(this.base + path, { method: body ? "POST" : "GET", headers: this.headers(), redirect: "error", signal: AbortSignal.timeout(this.timeoutMs), ...(body ? { body: JSON.stringify(body) } : {}) }); }
    catch (error) { throw new TalosError(`Talos Enterprise non risponde: avvia talos enterprise serve (${error instanceof Error ? error.message : String(error)})`, "OFFLINE"); }
    if (!response.ok) throw await this.problem(response);
    return await response.json() as T;
  }

  private async problem(response: Response): Promise<TalosError> {
    const { error, code } = await response.json().catch(() => ({})) as { readonly error?: string; readonly code?: string };
    return new TalosError(error ?? `errore ${response.status}`, code);
  }
}
