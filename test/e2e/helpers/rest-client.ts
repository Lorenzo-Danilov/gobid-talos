export interface PublicUser {
  id: string;
  email: string;
  displayName: string;
}

export interface AuthResult {
  token: string;
  user: PublicUser;
  expiresAt: number;
}

export interface Conversation {
  id: string;
  userId: string;
  title: string;
  model: string;
  createdAt: number;
  updatedAt: number;
}

export interface ConversationMessage {
  role: "user" | "assistant" | "system" | "tool";
  text: string;
  toolCalls?: unknown[];
  toolResults?: unknown[];
  ts: number;
}

export class RestClient {
  private token: string | null = null;
  constructor(private readonly baseUrl: string) {}

  setToken(token: string | null): void {
    this.token = token;
  }

  getToken(): string | null {
    return this.token;
  }

  private headers(json = true): Record<string, string> {
    const h: Record<string, string> = {};
    if (json) h["content-type"] = "application/json";
    if (this.token) h["authorization"] = `Bearer ${this.token}`;
    return h;
  }

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: { ...this.headers(body !== undefined),
        ...(path === "/api/auth/register" && process.env["TALOS_BACKEND_REGISTRATION_TOKEN"]
          ? { "X-Talos-Registration-Token": process.env["TALOS_BACKEND_REGISTRATION_TOKEN"] } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : undefined;
    if (!res.ok) {
      throw new Error(`${method} ${path} -> ${res.status}: ${text}`);
    }
    return data as T;
  }

  health(): Promise<{ ok: boolean }> {
    return this.req("GET", "/api/health");
  }

  async register(email: string, password: string, displayName?: string): Promise<AuthResult> {
    const r = await this.req<AuthResult>("POST", "/api/auth/register", {
      email,
      password,
      displayName,
    });
    this.token = r.token;
    return r;
  }

  async login(email: string, password: string): Promise<AuthResult> {
    const r = await this.req<AuthResult>("POST", "/api/auth/login", { email, password });
    this.token = r.token;
    return r;
  }

  me(): Promise<PublicUser> {
    return this.req("GET", "/api/auth/me");
  }

  listConversations(): Promise<{ conversations: Conversation[] }> {
    return this.req("GET", "/api/conversations");
  }

  createConversation(title?: string, model?: string): Promise<Conversation> {
    return this.req("POST", "/api/conversations", { title, model });
  }

  getConversation(id: string): Promise<{ conversation: Conversation; messages: ConversationMessage[] }> {
    return this.req("GET", `/api/conversations/${id}`);
  }

  renameConversation(id: string, title: string): Promise<Conversation> {
    return this.req("PATCH", `/api/conversations/${id}`, { title });
  }

  deleteConversation(id: string): Promise<void> {
    return this.req("DELETE", `/api/conversations/${id}`);
  }

  sendMessage(id: string, text: string): Promise<{ events: unknown[]; messages: ConversationMessage[] }> {
    return this.req("POST", `/api/conversations/${id}/messages`, { text });
  }
}
