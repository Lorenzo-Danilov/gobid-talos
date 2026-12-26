import type { ToolContext, ToolHandlerOutput } from "../core/types.js";
import { ToolOutputStore } from "../core/tool-result-store.js";
import { readTeamHandoff } from "../gobidgroup/team-handoff.js";
import { teamForSession, teamByKingdom } from "../gobidgroup/team-session.js";
import { pageOf } from "./pagination.js";
import { createHash } from "node:crypto";

export function outputArtifact(input: Record<string, unknown>, ctx: ToolContext): ToolHandlerOutput {
  const id = String(input["id"] ?? "");
  const fail = (output: string): ToolHandlerOutput => ({ output, isError: true });
  if (!ctx.sessionDir || !ctx.sessionId) return fail(`archivio non disponibile in questo contesto: ${id}`);
  const own = ctx.roomStoreId ?? ctx.sessionId;
  const scope = String(input["scope"] ?? own);
  const team = ctx.kingdom?.id ? teamByKingdom(ctx.kingdom.id) : teamForSession(ctx.sessionId);
  const saved = readTeamHandoff(ctx.sessionDir, ctx.sessionId, scope) ?? readTeamHandoff(ctx.sessionDir, ctx.sessionId);
  const scopes = new Set([own, ctx.sessionId, ctx.kingdom?.id, team?.id, saved?.id,
    ...(team?.members ?? []).flatMap((member) => (member.artifacts ?? []).map((ref) => ref.scope)),
    ...(saved?.members ?? []).flatMap((member) => (member.artifacts ?? []).map((ref) => ref.scope))]);
  if (!scopes.has(scope)) return fail("scope non associato a questa sessione o al suo team");
  const source = ToolOutputStore.open(ctx.sessionDir, scope);
  const text = source.text(id);
  let entry = source.entry(id);
  if (text === null || !entry) return fail(`risultato archiviato non trovato: ${id} (riesegui lo strumento)`);
  if (scope !== own) {
    const importKey = createHash("sha256").update(JSON.stringify([scope, id, entry.sha256 ?? entry.at])).digest("hex");
    entry = ToolOutputStore.open(ctx.sessionDir, own).put(`import-${importKey}`,
      entry.name, text, source.result(id) ?? undefined, entry.pageChars);
    if (!entry) return fail("impossibile conservare il riferimento condiviso nella sessione");
  }
  const ref = { id: entry.id, scope: own, name: entry.name, sha256: entry.sha256 ?? "", chars: entry.chars };
  const meta = { talosArtifact: ref, talosRetrievedId: entry.id };
  if (input["format"] === "metadata") return { output: JSON.stringify(ref), structuredContent: ref, _meta: meta };
  if (input["format"] === "structured") {
    const canonical = source.result(id);
    let data = canonical?.structuredContent;
    if (!data) {
      try { data = { value: JSON.parse(text) as unknown }; }
      catch { return fail("questo artefatto non contiene dati strutturati: usa page, query oppure offset/limit"); }
    }
    return { output: `Dati strutturati di ${entry.id} disponibili in structuredContent (tools.$result).`,
      structuredContent: data, _meta: meta };
  }
  const bounded = (value: unknown, fallback: number, max: number): number =>
    typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(0, Math.floor(value))) : fallback;
  const offset = bounded(input["offset"], 0, text.length);
  const limit = Math.max(1, bounded(input["limit"], 8000, 30000));
  if (typeof input["query"] === "string" && input["query"].length) {
    const query = input["query"];
    const matches: { offset: number; text: string }[] = [];
    let cursor = offset, chars = 0;
    while (matches.length < 50 && chars < limit) {
      const at = text.indexOf(query, cursor);
      if (at < 0) { cursor = text.length; break; }
      const start = Math.max(0, at - 120);
      const excerpt = text.slice(start, Math.min(text.length, at + query.length + 240, start + limit - chars));
      matches.push({ offset: at, text: excerpt });
      chars += excerpt.length;
      cursor = at + Math.max(1, query.length);
    }
    const data = { ...ref, matches, next_offset: cursor < text.length ? cursor : null };
    return { output: JSON.stringify(data), structuredContent: data, _meta: meta };
  }
  if (input["offset"] !== undefined || input["limit"] !== undefined) {
    const end = Math.min(text.length, offset + limit);
    const data = { ...ref, offset, next_offset: end < text.length ? end : null, text: text.slice(offset, end) };
    return { output: JSON.stringify(data), structuredContent: data, _meta: meta };
  }
  const page = Math.max(1, bounded(input["page"], 1, Number.MAX_SAFE_INTEGER));
  return { output: pageOf(text, `${entry.name} archiviato`, page, entry.id, entry.pageChars), _meta: meta };
}
