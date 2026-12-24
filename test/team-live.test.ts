import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentEvent } from "../src/core/types.js";
import type { LiveTeam, TeamMember } from "../src/gobidgroup/team-session.js";
import { __resetTeams, registerTeam, updateTeamMember } from "../src/gobidgroup/team-session.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import type { TuiTheme } from "../src/tui/branding.js";
import { getLanguage, setLanguage } from "../src/tui/i18n.js";
import { makeSink } from "../src/tui/repl.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { TeamLiveCard } from "../src/tui/team-live.js";
import { SeenTeamMessages, teamMessageRows } from "../src/tui/team-message-rows.js";
import { parseTeamMessages, teamToolArg, teamToolSummary } from "../src/tui/team-tool-presentation.js";
import { plainText } from "../src/tui/terminal-text.js";

const theme = new Proxy({}, { get: () => (text: string) => text }) as TuiTheme;

async function inItalian(check: () => void | Promise<void>): Promise<void> {
  const original = getLanguage();
  try { setLanguage("it"); await check(); } finally { setLanguage(original); }
}

const member = (slug: string, status: TeamMember["status"], extra: Partial<TeamMember> = {}): TeamMember => ({ slug, role: "r", mandate: "m", status, ...extra });

function harness(slugs: readonly string[]) {
  let now = 1_000_000, listener: (team: LiveTeam) => void = () => {}, released = false;
  const shown = new Map<string, (columns: number) => readonly string[]>();
  const card = new TeamLiveCard({ key: "c", index: 0, owns: item => slugs.includes(item.slug), style: theme, now: () => now, tickMs: 0,
    target: { setLiveRows: (key, _index, rows) => { shown.set(key, rows); }, clearLiveRows: key => { shown.delete(key); } },
    source: { subscribe: next => { listener = next; return () => { released = true; }; } }, activity: slug => slug === "api-rotte" ? "Legge api.ts" : undefined });
  return { card, advance: (ms: number) => { now += ms; }, released: () => released, rows: () => shown.get("c")?.(90) ?? [],
    emit: (...members: readonly TeamMember[]) => listener({ id: "k", sessionId: "s", members, startedAt: now, work: Promise.resolve(""), done: false, report: "", failed: false }) };
}

test("a running team shows who works, on what and for how long, then closes on one row", () => inItalian(() => {
  const h = harness(["api-rotte", "prove"]);
  h.emit(member("altro", "running"), member("api-rotte", "queued"), member("prove", "queued", { after: ["api-rotte"] }));
  h.emit(member("api-rotte", "running"), member("prove", "queued", { after: ["api-rotte"] }));
  h.card.result(false);
  h.advance(12_300);
  assert.deepEqual(h.rows(), ["   └ 0/2 conclusi · 1 al lavoro · 12,3 s", "     • Api rotte Legge api.ts · 12,3 s", "     ○ Prove aspetta Api rotte"]);
  h.emit(member("api-rotte", "completed"), member("prove", "running"));
  h.advance(5_000);
  assert.deepEqual(h.rows().slice(1), ["     ✓ Api rotte ha finito · 12,3 s", "     • Prove al lavoro · 5,0 s"]);
  h.emit(member("api-rotte", "completed"), member("prove", "completed"));
  h.advance(60_000);
  assert.deepEqual(h.rows(), ["   └ ✓ Completato · 2/2 collaboratori · 17,3 s"]);
  assert.equal(h.released(), true);
}));

test("failures name the agent and the reason, refused starts leave nothing behind", () => inItalian(() => {
  const h = harness(["api", "prove"]);
  h.emit(member("api", "running"), member("prove", "running"));
  h.card.result(false);
  h.advance(2_000);
  h.emit(member("api", "completed"), member("prove", "failed", { error: "3 prove rosse" }));
  assert.deepEqual(h.rows(), ["   └ ✗ Non riuscito · Prove · 3 prove rosse · 1/2 collaboratori · 2,0 s"]);
  const refused = harness(["api"]);
  refused.emit(member("api", "running"));
  refused.card.result(true);
  assert.deepEqual(refused.rows(), []);
  assert.equal(refused.released(), true);
}));

test("team tools speak in words, never in identifiers or raw input", () => inItalian(() => {
  assert.equal(teamToolArg("team_engage", { members: [{ slug: "a" }, { slug: "b" }], why: "parti indipendenti" }), "avvia 2 collaboratori · parti indipendenti");
  assert.equal(teamToolArg("team_say", { to: "stile-chat", group: "team-in-chat", tasks: ["T05"] }), "a Stile chat · nuovo incarico: Team in chat T05");
  assert.equal(teamToolArg("team_say", { text: "ciao" }), "a tutto il team");
  assert.equal(teamToolSummary("team_report", "stanno ancora lavorando: api-rotte, prove.\n[api-rotte] running"), "Ancora al lavoro: Api rotte, Prove");
  assert.equal(teamToolSummary("team_report", "non hanno ancora finito dopo 60s: prove. Richiama team_report piu' tardi."), "Ancora al lavoro: Prove");
  assert.equal(teamToolSummary("team_wait", "nessuna risposta entro 30s: stanno ancora lavorando prove. Vai avanti con quello che puoi."), "Ancora al lavoro: Prove");
  assert.equal(teamToolSummary("team_inbox", "niente di nuovo"), "Nessun messaggio nuovo");
  assert.equal(teamToolSummary("list_agents", JSON.stringify({ agents: [{}], sessions: [] })), "1 collaboratore");
}));

test("messages keep their lines, tell results apart and hide only the long tail", () => inItalian(() => {
  const [first, second] = parseTeamMessages("api -> orchestratore: uno\ndue\nprove -> tutti: Completato: 14 prove passate");
  assert.deepEqual(first, { from: "api", to: "orchestratore", text: "uno\ndue" });
  assert.equal(teamMessageRows(first!, 80, theme).heading, " ← Api");
  assert.deepEqual(teamMessageRows(second!, 80, theme), { heading: " ✓ Prove ha finito", visible: ["   │ 14 prove passate"], hidden: [], more: teamMessageRows(second!, 80, theme).more });
  const long = teamMessageRows({ from: "", to: "api", text: Array.from({ length: 9 }, (_, index) => `riga ${index}`).join("\n") }, 80, theme);
  assert.equal(long.heading, null);
  assert.deepEqual([long.visible.length, long.hidden.length, long.more.trim()], [4, 5, "▸ altre 5 righe"]);
  const seen = new SeenTeamMessages();
  seen.add(first!);
  assert.deepEqual(seen.unseen([first!, second!]), [second]);
}));

test("in the chat team, messages and checks read as a conversation", () => inItalian(async () => {
  __resetTeams();
  const review = new ReviewStore(); review.begin("test");
  const input = new BottomInput({ review, promptText: () => "> ", footerLines: () => [], hint: () => "", completion: () => null, onSubmit: async () => {}, onQuit: () => {}, verbosity: () => "low" });
  const inner = input as unknown as { active: boolean; alternateScreen: boolean; paintedRows: readonly string[]; cols(): number; rows(): number; render(): void; paint(rows: readonly string[]): void };
  inner.active = true; inner.alternateScreen = true; inner.cols = () => 110; inner.rows = () => 50; inner.paint = rows => { inner.paintedRows = rows; };
  const sink = makeSink(theme, () => 110, process.cwd(), {}, input);
  const send = (event: AgentEvent): void => { review.record(event); sink(event); };
  const call = (id: string, name: string, args: Record<string, unknown>): void => send({ type: "tool_call", call: { type: "tool_call", id, name, input: args } });
  const result = (id: string, output: string): void => send({ type: "tool_result", result: { type: "tool_result", callId: id, output } });
  const view = (): string => { inner.render(); return inner.paintedRows.map(plainText).join("\n"); };
  let finish: (report: string) => void = () => {};
  try {
    call("e", "team_engage", { members: [{ slug: "api", mandate: "MANDATO" }, { slug: "prove", mandate: "MANDATO" }] });
    registerTeam({ id: "chat-team", sessionId: "s", at: Date.now(), work: new Promise(resolve => { finish = resolve; }), members: [member("api", "queued"), member("prove", "queued")] });
    updateTeamMember("chat-team", "api", { status: "running" });
    result("e", "Squadra al lavoro: api, prove");
    call("m", "team_say", { to: "api", text: "Usa la rotta nuova." }); result("m", "detto orchestratore -> api: Usa la rotta nuova.");
    call("i", "team_inbox", {}); result("i", "api -> orchestratore: Rotta pronta.");
    for (const id of ["r1", "r2", "r3"]) { call(id, "team_report", {}); result(id, "stanno ancora lavorando: api, prove."); }
    send({ type: "text", delta: "Vado avanti." });
    const running = view();
    assert.match(running, /Team avvia 2 collaboratori[^\n]*\n +└ 0\/2 conclusi · 1 al lavoro[^\n]*\n +• Api [^\n]*\n +○ Prove in attesa/);
    assert.match(running, /Messaggio a Api[^\n]*\n(?: +└ Inviato\n)? +│ Usa la rotta nuova\./);
    assert.match(running, /← Api\n +│ Rotta pronta\./);
    assert.match(running, /▸ 3 controlli del team/);
    assert.doesNotMatch(running, /team_|MANDATO|orchestratore|\{"/);
    send({ type: "done" });
    updateTeamMember("chat-team", "api", { status: "completed" });
    finish("ok");
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.match(view(), /Team avvia 2 collaboratori[^\n]*\n +└ ✓ Completato · 2\/2 collaboratori/);
  } finally { sink.close(); input.setStatus(null); inner.active = false; __resetTeams(); }
}));
