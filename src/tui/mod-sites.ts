import type { AgentSession } from "./agent-sessions.js";
import type { ModSiteCache } from "./mod-site-cache.js";
import { oneLine, plainText } from "./terminal-text.js";
import type { AbovePromptArrangement } from "./mod-above-prompt-host.js";
import { stackUnderlays, underlayRow, type UnderlayRow } from "./underlay-composite.js";

export interface ModSitesHooks {
  agentRow?(session: AgentSession, width: number): { lines?: readonly string[]; hidden?: boolean } | undefined;
  turnDuration?(word: string, durationMs: number, columns: number): string | undefined;
  toolProgress?(callId: string, hint: string, columns: number): string | undefined;
  underlay?(columns: number, rows: number, isWorking: boolean): readonly UnderlayRow[] | undefined;
  tip?(slot: number, candidates: readonly { id: string; label: string }[]): string | null | undefined;
}

const joinedLines = (lines: readonly string[] | undefined): string | undefined => lines?.length ? lines.map(text => oneLine(text)).join(" ") : undefined;

export function createModSites(cache: ModSiteCache) {
  return {
    agentRow(session: AgentSession, width: number) {
      const status = session.running ? "running" : session.live ? "idle" : "completed";
      const result = cache.site("AgentRow", session.id, { id: session.id, description: oneLine(session.goal || session.actor), type: session.actor, status,
        rowIds: [session.id], columns: width, isHidden: false }, width);
      if (result?.props?.isHidden === true) return { hidden: true };
      return result?.lines ? { lines: result.lines } : undefined;
    },
    turnDuration(word: string, durationMs: number, columns: number) {
      const result = cache.site("TurnDuration", "turn", { word: oneLine(plainText(word)), durationMs: Math.floor(durationMs / 1000) * 1000 }, columns);
      return joinedLines(result?.lines);
    },
    toolProgress(callId: string, hint: string, columns: number) {
      const text = cache.text("ToolProgress", callId, { tool_use_id: callId, kind: "background_hint", hint }, columns, hint, "hint");
      return text === hint ? undefined : oneLine(text);
    },
    promptHint(hint: string, isDraft: boolean, isWorking: boolean, columns: number): string {
      return cache.text("PromptHint", "prompt-hint", { isDraft, isWorking, hint: plainText(hint) }, columns, hint, "hint");
    },
    abovePromptList(plugins: readonly string[], state: AbovePromptArrangement): readonly string[] | undefined {
      const result = cache.site("AbovePromptList", "above-prompt-list", { rows: plugins.map(plugin => ({ plugin, tree: null })), hasSurvey: false,
        isCollapsed: state.isCollapsed, isFocused: state.isFocused, isWorking: state.isWorking, maxRows: state.maxRows, bodyColumns: state.bodyColumns, scroll: { offset: 0 }, view: state.view }, state.bodyColumns);
      const rows = result?.props?.rows;
      if (!Array.isArray(rows)) return undefined;
      return rows.flatMap(row => row && typeof row === "object" && typeof (row as { plugin?: unknown }).plugin === "string" && plugins.includes((row as { plugin: string }).plugin) ? [(row as { plugin: string }).plugin] : []);
    },
    besidePrompt(maxColumns: number, isWorking: boolean, view: { agentId?: string }): readonly string[] {
      const props = { maxColumns, floatRows: 0, floatColumns: 0, isWorking, view };
      const plugins = cache.owners("BesidePrompt", "beside-prompt", props);
      if (!plugins.length || maxColumns < 1) return [];
      const listed = cache.site("BesidePromptList", "beside-prompt-list", { plugins: [...plugins] }, maxColumns)?.props?.plugins;
      const order = Array.isArray(listed) ? listed.filter((plugin): plugin is string => typeof plugin === "string" && plugins.includes(plugin)) : plugins;
      return order.flatMap(plugin => {
        const cell = joinedLines(cache.site("BesidePrompt", "beside-prompt:" + plugin, props, maxColumns, plugin)?.lines);
        return cell ? [cell] : [];
      });
    },
    underlay(columns: number, rows: number, isWorking: boolean): readonly UnderlayRow[] | undefined {
      const props = { columns, rows, isWorking, view: {} };
      const plugins = cache.owners("Underlay", "underlay", props);
      if (!plugins.length || columns < 1 || rows < 1) return undefined;
      const listed = cache.site("UnderlayList", "underlay-list", { plugins: [...plugins] }, columns)?.props?.plugins;
      const order = Array.isArray(listed) ? listed.filter((plugin): plugin is string => typeof plugin === "string" && plugins.includes(plugin)) : plugins;
      const layers = order.flatMap(plugin => {
        const lines = cache.site("Underlay", "underlay:" + plugin, props, columns + 2, plugin)?.lines;
        return lines ? [lines.slice(0, rows).map(line => underlayRow(line, columns))] : [];
      });
      return layers.length ? stackUnderlays(layers, rows) : undefined;
    },
    sessionMode(modes: readonly string[], columns: number): string | undefined {
      const result = cache.site("SessionMode", "session-mode", { modes: [...modes] }, columns);
      if (result?.lines) return joinedLines(result.lines);
      const rewritten = result?.props?.modes;
      return Array.isArray(rewritten) && rewritten.every(mode => typeof mode === "string") ? rewritten.join(" & ") || undefined : undefined;
    },
  } satisfies ModSitesHooks & Record<string, unknown>;
}
