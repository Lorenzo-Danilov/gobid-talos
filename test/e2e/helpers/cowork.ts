export interface CoworkMember {
  id: string;
  displayName: string;
  userId?: string;
  role: string;
}

export interface CoworkWorkspace {
  id: string;
  name: string;
  root: string;
  model: string;
  members: CoworkMember[];
}

export interface CoworkSyncEvent {
  seq: number;
  type: string;
  workspaceId: string;
  origin: string;
  ts: number;
  payload?: unknown;
}

export interface CoworkModule {
  createStore?: (...args: unknown[]) => unknown;
  createWorkspace?: (...args: unknown[]) => unknown;
  [k: string]: unknown;
}

export async function loadCowork(): Promise<CoworkModule | null> {
  const candidates = [
    "../../../src/cowork/index.ts",
    "../../../src/cowork/store.ts",
    "../../../src/cowork/sdk.ts",
  ];
  for (const c of candidates) {
    try {
      const mod = (await import(c)) as CoworkModule;
      if (mod && typeof mod === "object") return mod;
    } catch {
    }
  }
  return null;
}
