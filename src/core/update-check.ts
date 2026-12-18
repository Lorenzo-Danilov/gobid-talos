import type { CliArgs } from "./cli-args.js";
import { runUpdateCommand, type UpdateRunner } from "./update-process.js";
import { fetchSignedRelease, type ReleaseTrust } from "./signed-release.js";
import { nativeRuntime } from "../distribution/native-runtime.js";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { talosConfigDir } from "./env-paths.js";

export const TALOS_REPOSITORY = "Lorenzo-Danilov/gobid-talos";
export const TALOS_RELEASES_URL = `https://github.com/${TALOS_REPOSITORY}/releases`;
export const TALOS_UPDATE_BRANCH = "Production";
const GITHUB_API = "https://api.github.com/";
const TAGS_PATH = `repos/${TALOS_REPOSITORY}/tags?per_page=100`;
const MAX_CANDIDATE_TAGS = 3;
const comparePath = (tag: string) => `repos/${TALOS_REPOSITORY}/compare/${encodeURIComponent(tag)}...${TALOS_UPDATE_BRANCH}`;

export interface TalosUpdate {
  readonly currentVersion: string;
  readonly version: string;
  readonly tag: string;
}

export type UpdateSource = "github" | "npm" | "gobidgroup";

export function parseUpdateVersion(value: unknown): { version: string; core: readonly bigint[]; prerelease: boolean } | null {
  if (typeof value !== "string" || value.length > 128) return null;
  const match = /^v?((0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)$/.exec(value);
  if (!match || match[0] !== value) return null;
  if (match[5]?.split(".").some(part => /^0\d+$/.test(part))) return null;
  return { version: match[1]!, core: [BigInt(match[2]!), BigInt(match[3]!), BigInt(match[4]!)], prerelease: Boolean(match[5]) };
}

export function updateFromRelease(currentVersion: string, data: unknown): TalosUpdate | null {
  if (!data || typeof data !== "object") return null;
  const release = data as Record<string, unknown>;
  if (release.draft !== false || release.prerelease !== false) return null;
  const current = parseUpdateVersion(currentVersion);
  const latest = parseUpdateVersion(release.tag_name);
  if (!current || !latest || latest.prerelease) return null;
  for (let i = 0; i < 3; i++) {
    if (latest.core[i]! < current.core[i]!) return null;
    if (latest.core[i]! > current.core[i]!) {
      return { currentVersion: current.version, version: latest.version, tag: release.tag_name as string };
    }
  }
  return current.prerelease
    ? { currentVersion: current.version, version: latest.version, tag: release.tag_name as string }
    : null;
}

export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
export interface UpdateCheckRecord { readonly checkedAt: number; readonly tag: string | null; readonly dismissed?: string }
const updateCheckFile = (env: NodeJS.ProcessEnv) => join(talosConfigDir(env), "update-check.json");

export function readUpdateCheck(env: NodeJS.ProcessEnv): UpdateCheckRecord | null {
  try {
    const data = JSON.parse(readFileSync(updateCheckFile(env), "utf8")) as Partial<UpdateCheckRecord>;
    if (typeof data.checkedAt !== "number" || !(data.tag === null || typeof data.tag === "string" && parseUpdateVersion(data.tag))) return null;
    const dismissed = typeof data.dismissed === "string" && parseUpdateVersion(data.dismissed) ? { dismissed: data.dismissed } : {};
    return { checkedAt: data.checkedAt, tag: data.tag, ...dismissed };
  } catch { return null; }
}

export function writeUpdateCheck(env: NodeJS.ProcessEnv, record: UpdateCheckRecord): void {
  try {
    const file = updateCheckFile(env), temporary = `${file}.${process.pid}.tmp`;
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(temporary, JSON.stringify(record) + "\n", { mode: 0o600 });
    renameSync(temporary, file);
  } catch { }
}

export function cachedTalosUpdate(currentVersion: string, record: UpdateCheckRecord | null): TalosUpdate | null {
  return record?.tag ? updateFromRelease(currentVersion, { tag_name: record.tag, draft: false, prerelease: false }) : null;
}

export function dismissUpdate(env: NodeJS.ProcessEnv, tag: string): void {
  const record = readUpdateCheck(env);
  writeUpdateCheck(env, { checkedAt: record?.checkedAt ?? 0, tag: record?.tag ?? tag, dismissed: tag });
}

export function isDismissedUpdate(update: TalosUpdate | null, record: UpdateCheckRecord | null): boolean {
  return Boolean(update && record?.dismissed === update.tag);
}

export function shouldCheckForUpdate(
  args: Pick<CliArgs, "mode" | "help" | "version">,
  env: NodeJS.ProcessEnv,
  inputIsTTY: boolean,
  outputIsTTY: boolean,
): boolean {
  return !nativeRuntime() && args.mode === "tui" && !args.help && !args.version && inputIsTTY && outputIsTTY
    && env.TALOS_NO_UPDATE_CHECK !== "1"
    && (!env.CI || /^(0|false)$/i.test(env.CI));
}

export async function checkForTalosUpdate(options: {
  readonly currentVersion: string;
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
  readonly run?: UpdateRunner;
  readonly source?: UpdateSource;
} & ReleaseTrust): Promise<TalosUpdate | null> {
  if (!parseUpdateVersion(options.currentVersion)) return null;
  if (options.source === "gobidgroup" || options.source === "npm") {
    try {
      const release = await fetchSignedRelease("latest", { fetch: options.fetch, timeoutMs: options.timeoutMs ?? 2_500, trustedKeys: options.trustedKeys });
      return updateFromRelease(options.currentVersion, { tag_name: `v${release.version}`, draft: false, prerelease: false });
    } catch { return null; }
  }
  const github = githubReader(options);
  const tags = await github(TAGS_PATH);
  for (const update of productionTagCandidates(options.currentVersion, tags)) {
    if (taggedCommitIsOnBranch(await github(comparePath(update.tag)))) return update;
  }
  return null;
}

export function productionTagCandidates(currentVersion: string, tags: unknown): readonly TalosUpdate[] {
  if (!Array.isArray(tags)) return [];
  const updates = tags.flatMap(tag => {
    const name = tag && typeof tag === "object" ? (tag as Record<string, unknown>).name : undefined;
    const update = updateFromRelease(currentVersion, { tag_name: name, draft: false, prerelease: false });
    return update ? [update] : [];
  });
  return updates.map(update => ({ update, core: parseUpdateVersion(update.version)!.core }))
    .sort((a, b) => compareCore(b.core, a.core)).slice(0, MAX_CANDIDATE_TAGS).map(entry => entry.update);
}

export function taggedCommitIsOnBranch(comparison: unknown): boolean {
  if (!comparison || typeof comparison !== "object") return false;
  const status = (comparison as Record<string, unknown>).status;
  return status === "ahead" || status === "identical";
}

function compareCore(a: readonly bigint[], b: readonly bigint[]): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! > b[i]! ? 1 : -1;
  return 0;
}

export function githubReader(options: {
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
  readonly run?: UpdateRunner;
}): (path: string) => Promise<unknown> {
  const deadline = Date.now() + (options.timeoutMs ?? 2_500);
  const token = options.env.GH_TOKEN || options.env.GITHUB_TOKEN;
  let anonymousApiAvailable = true;
  return async path => {
    if (anonymousApiAvailable) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.max(1, Math.floor((deadline - Date.now()) / 2)));
      try {
        const response = await (options.fetch ?? fetch)(GITHUB_API + path, {
          headers: { Accept: "application/vnd.github+json", "User-Agent": "gobidgroup-talos-update",
            ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          redirect: "error",
          signal: controller.signal,
        });
        if (response.ok) return await response.json();
        await response.body?.cancel();
      } catch { }
      finally { clearTimeout(timer); }
      anonymousApiAvailable = false;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const json = await Promise.race([
        (options.run ?? runUpdateCommand)({ command: "gh", args: ["api", "--hostname", "github.com", path],
          cwd: options.cwd, env: { ...options.env, GH_PROMPT_DISABLED: "1" }, timeoutMs: remaining }),
        new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("timeout")), remaining); }),
      ]);
      return JSON.parse(json);
    } catch { return null; }
    finally { clearTimeout(timer); }
  };
}
