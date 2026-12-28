import { DashboardError, type Call } from "./upstream.js";

interface Chat { readonly id: string; readonly name: string | null; readonly updatedAt: number; readonly messages: number; readonly preview: string; readonly archived?: boolean }
interface RecentChat extends Chat { readonly project: string; readonly projectName: string }
interface ProjectInfo { readonly id: string; readonly name: string; readonly folder?: string; readonly chats: number; readonly memories: number; readonly tokens: number; readonly calls: number; readonly lastAt: number }
interface Usage { readonly tokens: number; readonly calls: number; readonly sessions: number; readonly incomplete: boolean; readonly days: Readonly<Record<string, number>>; readonly providers: Readonly<Record<string, number>>; readonly models: Readonly<Record<string, number>>; readonly longestRequestMs: number; readonly reportedCostUsd: number }
export interface Summary { readonly at: number; readonly readOnly: boolean; readonly projects: readonly ProjectInfo[]; readonly chats: number; readonly knownChats: number; readonly chatDays: Readonly<Record<string, number>>; readonly usage: Usage; readonly recent: readonly RecentChat[]; readonly parts: Readonly<Record<string, number>>; readonly skipped: number }

const KEEP_MS = 120_000, TOGETHER = 4;

async function each<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<readonly R[]> {
  const results: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: TOGETHER }, async () => { while (next < items.length) { const place = next++; results[place] = await work(items[place]!); } }));
  return results;
}
function dayKey(at: number): string {
  const date = new Date(at);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}
const added = (tables: readonly Readonly<Record<string, number>>[]): Record<string, number> => tables.reduce<Record<string, number>>((sum, table) => {
  for (const [name, value] of Object.entries(table)) sum[name] = (sum[name] ?? 0) + value;
  return sum;
}, {});
const total = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0);

function projectName(id: string, folder?: string): string {
  return folder?.split(/[\\/]/).filter(Boolean).at(-1) ?? id.replace(/-[a-f0-9]{16,}$/, "");
}

async function measure(call: Call, readOnly: boolean): Promise<Summary> {
  let skipped = 0;
  const soft = async <T>(work: Promise<T>, otherwise: T): Promise<T> => work.catch(error => { if (error instanceof DashboardError && error.code !== "offline") { skipped++; return otherwise; } throw error; });
  const { projects } = await call<{ projects: readonly { id: string; folder?: string; memories: number }[] }>("memory.projects");
  const listed = await each(projects, async project => ({ ...project, name: projectName(project.id, project.folder), ...await soft(call<{ chats: readonly Chat[] }>("chats.list", { project: project.id }), { chats: [] }) }));
  const used = listed.filter(project => project.chats.length || project.memories);
  const measured = await each(used, async project => ({ ...project, usage: project.chats.length ? await soft<Usage | undefined>(call<Usage>("usage.read", { project: project.id }), undefined) : undefined }));
  const count = async (operation: string, field: string, extra = {}): Promise<number> => Object.keys((await soft(call<Record<string, object>>(operation, { ...extra }), {}))[field] ?? {}).length;
  const [skills, agents, mcp, hooks, plugins, tools, integrations] = await Promise.all([count("skills.list", "skills"), count("files.list", "files", { kind: "agents" }), count("mcp.list", "servers"), count("hooks.list", "hooks"), count("plugins.list", "plugins"), count("tools.list", "tools"), count("integrations.list", "integrations")]);
  const usages = measured.flatMap(({ usage }) => usage ? [usage] : []);
  const known = measured.filter(({ folder, chats }) => folder && chats.length), recent = (known.length ? known : measured).flatMap(project => project.chats.filter(chat => !chat.archived).map((chat): RecentChat => ({ ...chat, project: project.id, projectName: project.name }))).sort((left, right) => right.updatedAt - left.updatedAt).slice(0, 8);
  return {
    chatDays: added(measured.flatMap(({ chats }) => chats.map(({ updatedAt }) => ({ [dayKey(updatedAt)]: 1 })))), at: Date.now(), readOnly, skipped, recent, chats: total(measured.map(({ chats }) => chats.length)), knownChats: total(known.map(({ chats }) => chats.length)), parts: { skills, agents, mcp, hooks, plugins, tools, integrations },
    projects: measured.map(({ id, name, folder, chats, memories, usage }): ProjectInfo => ({ id, name, ...(folder ? { folder } : {}), chats: chats.length, memories, tokens: usage?.tokens ?? 0, calls: usage?.calls ?? 0, lastAt: Math.max(0, ...chats.map(({ updatedAt }) => updatedAt)) })).sort((left, right) => Number(Boolean(right.folder)) - Number(Boolean(left.folder)) || right.lastAt - left.lastAt || right.memories - left.memories),
    usage: { tokens: total(usages.map(({ tokens }) => tokens)), calls: total(usages.map(({ calls }) => calls)), sessions: total(usages.map(({ sessions }) => sessions)), incomplete: usages.some(({ incomplete }) => incomplete), reportedCostUsd: total(usages.map(({ reportedCostUsd }) => reportedCostUsd)),
      longestRequestMs: Math.max(0, ...usages.map(({ longestRequestMs }) => longestRequestMs)), days: added(usages.map(({ days }) => days)), providers: added(usages.map(({ providers }) => providers)), models: added(usages.map(({ models }) => models)) },
  };
}

export function summaryOf(call: Call, readOnly: boolean): (fresh: boolean) => Promise<Summary> {
  let saved: Summary | undefined, working: Promise<Summary> | undefined;
  return async fresh => {
    if (!fresh && saved && Date.now() - saved.at < KEEP_MS) return saved;
    working ??= measure(call, readOnly).then(result => saved = result).finally(() => { working = undefined; });
    return working;
  };
}
