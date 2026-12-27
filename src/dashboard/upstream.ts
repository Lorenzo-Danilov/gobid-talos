import type { OpenSource } from "../client/sources.js";

export class DashboardError extends Error {
  constructor(message: string, readonly code: string, readonly status = 400) { super(message); }
}

export type Call = <T>(operation: string, fields?: Readonly<Record<string, unknown>>) => Promise<T>;
export interface Upstream { readonly call: Call; reach(path: string, init?: RequestInit): Promise<Response> }

async function answered<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({})) as { readonly error?: string; readonly code?: string };
  if (!response.ok) throw new DashboardError(body.error ?? "risposta non valida", body.code ?? "invalid", response.status);
  return body as T;
}

export function upstream(open: () => Promise<OpenSource>, readOnly: boolean): Upstream {
  let writes: Promise<ReadonlySet<string>> | undefined;
  const reach = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const source = await open().catch((error: Error) => { throw new DashboardError(error.message, "offline", 502); });
    try { return await fetch(source.url + "/api/admin" + path, { ...init, redirect: "error", headers: { ...init.headers as Record<string, string>, Authorization: "Bearer " + source.token } }); }
    catch (error) {
      if (init.signal?.aborted) throw error;
      throw new DashboardError(`${source.name} non risponde: controlla che Talos sia acceso su quel computer`, "offline", 502);
    }
  };
  const writing = (): Promise<ReadonlySet<string>> => writes ??= reach("/operations").then(response => answered<{ readonly operations: readonly { readonly name: string; readonly write: boolean }[] }>(response))
    .then(({ operations }) => new Set(operations.filter(({ write }) => write).map(({ name }) => name))).catch(error => { writes = undefined; throw error; });
  return {
    reach,
    call: async <T>(operation: string, fields: Readonly<Record<string, unknown>> = {}): Promise<T> => {
      if (readOnly && (await writing()).has(operation)) throw new DashboardError("la dashboard è in sola lettura", "forbidden", 403);
      return (await answered<{ readonly result: T }>(await reach("/operations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...fields, operation }) }))).result;
    },
  };
}
