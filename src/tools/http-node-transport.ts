import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { gunzipSync, inflateSync, brotliDecompressSync } from "node:zlib";
import { isIP } from "node:net";
import { checkServerIdentity } from "node:tls";

export function nodeHttpRequest(url: URL, options: { method: string; headers: Headers; body?: string; signal: AbortSignal; socketPath?: string; address?: string;maxResponseBytes?:number }): Promise<Response> {
  return new Promise((resolve, reject) => {
    const maxBytes=options.maxResponseBytes??64000;
    if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>8388608)throw new Error("Limite risposta HTTP non valido");
    const headers = new Headers(options.headers); headers.set("host", url.host);
    if (options.address !== undefined && !isIP(options.address)) throw new Error("Indirizzo HTTP fissato non valido");
    const hostname = url.hostname.replace(/^\[|\]$/g, "");
    if (!headers.has("accept-encoding")) headers.set("accept-encoding", "identity");
    const request = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = request({ protocol: url.protocol, method: options.method, path: url.pathname + url.search,
      ...(options.socketPath ? { socketPath: options.socketPath } : { hostname: options.address ?? hostname, port: url.port || (url.protocol === "https:" ? 443 : 80) }),
      headers: Object.fromEntries(headers), signal: options.signal, agent: false,
      ...(url.protocol === "https:" ? { rejectUnauthorized: true, servername: isIP(hostname) ? undefined : hostname,
        checkServerIdentity: (_name: string, cert: import("node:tls").PeerCertificate) => checkServerIdentity(hostname, cert) } : {}),
    }, response => {
      const chunks: Buffer[] = []; let size = 0;
      response.on("error", reject);
      response.on("aborted", () => reject(new Error("Risposta HTTP interrotta")));
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) { req.destroy(new Error("Risposta troppo grande")); response.destroy(); } else chunks.push(chunk);
      });
      response.on("end", () => {
        try {
          let body = Buffer.concat(chunks, size);
          const encoding = response.headers["content-encoding"];
          if (body.length && encoding === "gzip") body = gunzipSync(body, { maxOutputLength: maxBytes });
          else if (body.length && encoding === "deflate") body = inflateSync(body, { maxOutputLength: maxBytes });
          else if (body.length && encoding === "br") body = brotliDecompressSync(body, { maxOutputLength: maxBytes });
          else if (body.length && encoding && encoding !== "identity") throw new Error("Codifica HTTP non supportata");
          const resultHeaders = new Headers();
          for (const [name, values] of Object.entries(response.headers)) for (const value of Array.isArray(values) ? values : values === undefined ? [] : [values]) resultHeaders.append(name, value);
          const status = response.statusCode ?? 500;
          const result = new Response([204, 205, 304].includes(status) || options.method === "HEAD" ? null : new Uint8Array(body),
            { status, statusText: response.statusMessage, headers: resultHeaders });
          Object.defineProperty(result, "url", { value: url.href }); resolve(result);
        } catch (error) { reject(error); }
      });
    });
    req.on("error", reject);
    req.on("upgrade", (_response, socket) => { socket.destroy(); reject(new Error("Upgrade HTTP non supportato")); });
    req.end(options.body);
  });
}
