export const MCP_SIGN_IN_NOW = "Accedi ora";
export const MCP_SIGN_IN_LATER = "Non ora";

export interface McpSignInOfferHost {
  readonly ask?: (question: string, options?: readonly string[], signal?: AbortSignal) => Promise<string | null>;
  readonly authenticate?: (signal: AbortSignal) => Promise<boolean>;
  readonly signal: AbortSignal;
}

export async function offerMcpSignIn(server: string, host: McpSignInOfferHost): Promise<boolean> {
  if (!host.ask || !host.authenticate || host.signal.aborted) return false;
  const answer = await host.ask(`Il server MCP ${server} chiede di accedere per completare questa chiamata. Accedere adesso?`, [MCP_SIGN_IN_NOW, MCP_SIGN_IN_LATER], host.signal);
  if (answer !== MCP_SIGN_IN_NOW || host.signal.aborted) return false;
  try { return await host.authenticate(host.signal); } catch { return false; }
}
