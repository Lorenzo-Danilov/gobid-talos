import { mentionToken } from "./file-suggestions.js";
import { tr } from "./i18n.js";
import type { MentionSources } from "./mention-sources.js";
import type { ModCompletion } from "./mod-autocomplete.js";
import { plainText } from "./terminal-text.js";

const MAX_ROWS = 50, FRESH_MS = 5000, RESOURCES_FRESH_MS = 60_000;
const NAMEABLE = /^[^\s`'"<>|;#]+$/;

export interface McpResource { readonly uri: string; readonly name: string }
interface Entry { readonly label: string; readonly detail: string; readonly value: string; readonly open?: boolean }

export class SourceSuggestions {
  private readonly cached = new Map<string, { readonly at: number; readonly entries: readonly Entry[] }>();
  private readonly loading = new Set<string>();
  constructor(private readonly options: {
    readonly sources: Pick<MentionSources, "agents" | "chats" | "servers">;
    readonly resources: (server: string) => Promise<readonly McpResource[]>;
    readonly changed: () => void;
    readonly now?: () => number;
  }) {}

  merge(files: readonly ModCompletion[], text: string, cursor: number): readonly ModCompletion[] {
    const token = text.includes("@") ? mentionToken(text, cursor) : undefined;
    if (!token || text[token.start + 1] === '"') return files;
    const rows = (entries: readonly Entry[]): readonly ModCompletion[] => entries.slice(0, MAX_ROWS).map(({ label, detail, value, open }) => ({
      name: plainText(label).replace(/\s+/g, " ").slice(0, 80), description: plainText(detail).replace(/\s+/g, " ").slice(0, 200), value: "@" + value + (open ? "" : " "), pick: true, open: open === true, replace: { start: token.start, end: cursor } }));
    const at = token.query.indexOf(":"), group = token.query.slice(0, at), wanted = token.query.slice(at + 1).toLowerCase();
    if (at > 0) {
      const entries = this.entries(group);
      if (!entries) return files;
      if (entries.some(entry => entry.value === token.query)) return [];
      return rows(entries.filter(entry => (entry.value.slice(at + 1) + " " + entry.label).toLowerCase().includes(wanted)));
    }
    const query = token.query.toLowerCase(), named = this.groups().filter(entry => entry.value.toLowerCase().startsWith(query));
    if (!query) return [...files, ...rows(named)];
    const agents = query.length > 1 ? this.entries("agent")!.filter(entry => entry.label.toLowerCase().includes(query)) : [];
    return query.length > 1 ? [...rows(named), ...files, ...rows(agents)] : [...files, ...rows(named)];
  }

  private groups(): readonly Entry[] {
    return [{ label: "agent:", detail: tr("affida il lavoro a un collaboratore", "hand the work to an agent"), value: "agent:", open: true },
      { label: "chat:", detail: tr("richiama un'altra conversazione", "bring in another conversation"), value: "chat:", open: true },
      ...this.options.sources.servers().map(server => ({ label: server + ":", detail: tr("risorse del server MCP", "resources of the MCP server"), value: server + ":", open: true }))];
  }

  private entries(group: string): readonly Entry[] | undefined {
    const { agents, chats, servers } = this.options.sources, name = tr("collaboratore", "agent");
    if (group === "agent") return this.remember(group, () => agents().filter(agent => NAMEABLE.test(agent.name)).map(agent => ({ label: agent.name, detail: name + " · " + agent.description, value: "agent:" + agent.name })));
    if (group === "chat") return this.remember(group, () => chats().map(chat => ({ label: chat.name || chat.id, detail: "chat · " + chat.id, value: "chat:" + chat.id })));
    if (!servers().includes(group)) return undefined;
    this.load(group);
    return this.cached.get(group)?.entries ?? [];
  }

  private now(): number { return (this.options.now ?? Date.now)(); }

  private remember(group: string, read: () => readonly Entry[]): readonly Entry[] {
    const known = this.cached.get(group);
    if (known && this.now() - known.at < FRESH_MS) return known.entries;
    const entries = read();
    this.cached.set(group, { at: this.now(), entries });
    return entries;
  }

  private load(server: string): void {
    const known = this.cached.get(server);
    if (this.loading.has(server) || known && this.now() - known.at < RESOURCES_FRESH_MS) return;
    this.loading.add(server);
    void this.options.resources(server).catch((): readonly McpResource[] => []).then(found => {
      this.loading.delete(server);
      this.cached.set(server, { at: this.now(), entries: found.filter(item => NAMEABLE.test(item.uri)).map(item => ({ label: item.name || item.uri, detail: item.uri, value: server + ":" + item.uri })) });
      this.options.changed();
    });
  }
}
