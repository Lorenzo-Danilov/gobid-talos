import type { IncomingMessage } from "node:http";
import { signToken, verifyToken } from "./crypto.js";
import type { UserStore } from "./users.js";
import { HttpError, toPublicUser, type AuthResult, type AuthTokenPayload, type User } from "./types.js";
import type { BackendConfig } from "./config.js";

export class AuthService {
  constructor(
    private readonly users: UserStore,
    private readonly config: BackendConfig,
  ) {}

  register(email: string, password: string, displayName?: string): AuthResult {
    const user = this.users.register(email, password, displayName);
    return this.issue(user);
  }

  login(email: string, password: string): AuthResult {
    const user = this.users.authenticate(email, password);
    return this.issue(user);
  }

  private issue(user: User): AuthResult {
    const { token, expiresAt } = signToken(
      { sub: user.id, email: user.email },
      this.config.jwtSecret,
      this.config.tokenTtlSeconds,
    );
    return { token, user: toPublicUser(user), expiresAt };
  }

  resolve(token: string | undefined | null): { payload: AuthTokenPayload; user: User } | null {
    if (!token) return null;
    const payload = verifyToken(token, this.config.jwtSecret);
    if (!payload) return null;
    const user = this.users.get(payload.sub);
    if (!user) return null;
    return { payload, user };
  }

  static extractToken(req: IncomingMessage): string | null {
    const auth = req.headers["authorization"];
    if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
      return auth.slice(7).trim();
    }
    try {
      const url = new URL(req.url ?? "", "http://localhost");
      const q = url.searchParams.get("token");
      if (q) return q;
    } catch { }
    return null;
  }

  requireUser(req: IncomingMessage): User {
    const resolved = this.resolve(AuthService.extractToken(req));
    if (!resolved) throw new HttpError(401, "autenticazione richiesta", "unauthorized");
    return resolved.user;
  }
}
