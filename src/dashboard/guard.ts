export interface Asked { readonly host: string; readonly path: string; readonly method: string; readonly origin?: string; readonly site?: string; readonly type?: string }

const LOCAL = /^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/;

export function refusal({ host, path, method, origin, site, type }: Asked): string | undefined {
  if (!LOCAL.test(host)) return "indirizzo non ammesso";
  const page = (method === "GET" || method === "HEAD") && !/^\/+api(?:\/|$)/i.test(path);
  if (page) return undefined;
  if (site && site !== "same-origin") return "richiesta da un altro sito";
  if (origin && origin !== "http://" + host) return "origine non ammessa";
  if (method === "GET") return undefined;
  if (method !== "POST" || !origin) return "richiesta non ammessa";
  return type?.split(";")[0]?.trim() === "application/json" ? undefined : "serve JSON";
}
