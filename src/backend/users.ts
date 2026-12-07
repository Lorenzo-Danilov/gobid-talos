import { appendFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { hashPassword, verifyPassword, newId } from "./crypto.js";
import { HttpError, toPublicUser, type User, type PublicUser } from "./types.js";

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export class UserStore {
  private readonly byId = new Map<string, User>();
  private readonly byEmail = new Map<string, User>();

  private constructor(private readonly file: string) {}

  static open(dataDir: string): UserStore {
    mkdirSync(dataDir, { recursive: true });
    const store = new UserStore(join(dataDir, "users.jsonl"));
    if (existsSync(store.file)) {
      const raw = readFileSync(store.file, "utf8");
      for (const line of raw.split("\n")) {
        if (!line.trim()) continue;
        try {
          const u = JSON.parse(line) as User;
          store.byId.set(u.id, u);
          store.byEmail.set(normalizeEmail(u.email), u);
        } catch { }
      }
    }
    return store;
  }

  get(id: string): User | undefined {
    return this.byId.get(id);
  }

  getPublic(id: string): PublicUser | undefined {
    const u = this.byId.get(id);
    return u ? toPublicUser(u) : undefined;
  }

  register(email: string, password: string, displayName?: string): User {
    const norm = normalizeEmail(email);
    if (!norm || !norm.includes("@")) throw new HttpError(400, "email non valida", "invalid_email");
    if (!password || password.length < 8) {
      throw new HttpError(400, "password troppo corta (min 8)", "weak_password");
    }
    if (this.byEmail.has(norm)) throw new HttpError(409, "email gia' registrata", "email_taken");

    const user: User = {
      id: newId("usr"),
      email: norm,
      displayName: (displayName ?? norm.split("@")[0] ?? "user").trim(),
      passwordHash: hashPassword(password),
      createdAt: Date.now(),
    };
    this.persist(user);
    return user;
  }

  authenticate(email: string, password: string): User {
    const user = this.byEmail.get(normalizeEmail(email));
    if (!user || !verifyPassword(password, user.passwordHash)) {
      throw new HttpError(401, "credenziali non valide", "bad_credentials");
    }
    return user;
  }

  private persist(user: User): void {
    this.byId.set(user.id, user);
    this.byEmail.set(normalizeEmail(user.email), user);
    appendFileSync(this.file, JSON.stringify(user) + "\n", "utf8");
  }
}
