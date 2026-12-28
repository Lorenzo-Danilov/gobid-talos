export type EnterpriseErrorCode = "invalid" | "not_found" | "conflict" | "forbidden" | "unsupported";

export class EnterpriseError extends Error {
  constructor(message: string, readonly code: EnterpriseErrorCode = "invalid") { super(message); this.name = "EnterpriseError"; }
}
