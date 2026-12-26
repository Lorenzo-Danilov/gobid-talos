import { boundedResponseText } from "../core/bounded-response.js";
import { recordOrEmpty } from "../core/values.js";

export const HEADER_MISMATCH = -32020;
export const UNSUPPORTED_VERSION = -32022;

export class McpReplyError extends Error {
  constructor(message: string, readonly code?: number) { super(message); }
}

export function replyError(error: unknown, message = "Il server MCP ha restituito un errore"): McpReplyError {
  const code = recordOrEmpty(error)["code"];
  return new McpReplyError(message, typeof code === "number" ? code : undefined);
}

export async function refusedResponse(response: Response): Promise<Error> {
  const message = `Connessione MCP: HTTP ${response.status}`;
  if (response.status >= 500 || !response.headers.get("content-type")?.includes("json")) { await response.body?.cancel(); return response.status >= 500 ? new Error(message) : new McpReplyError(message); }
  try { return replyError(recordOrEmpty(JSON.parse(await boundedResponseText(response, 64 * 1024)))["error"], message); }
  catch { return new McpReplyError(message); }
}
