import { mkdirSync, writeFileSync } from "node:fs";
import { makeTheme, renderUserMessage, renderAssistantSegment } from "../src/tui/branding.js";
import type { TalosUiConfig } from "../src/core/config.js";
import { BottomInput } from "../src/tui/bottom-input.js";
import { ReviewStore } from "../src/tui/review-store.js";
import { ReviewScreen } from "../src/tui/review-screen.js";
import { GOBIDGROUP_DARK, GOBIDGROUP_LIGHT } from "../src/tui/theme.js";
import { buildTerminalHeader } from "../src/tui/status-line.js";
import type { AgentEvent } from "../src/core/types.js";
import { commandsByCategory } from "../src/tui/commands.js";
import { filterOptions, pickerPageSize, renderSelector, selectOption } from "../src/tui/selector.js";
import { previewLive } from "./preview-live.js";
import { terminalWidth } from "../src/tui/terminal-text.js";
import { CostTracker } from "../src/tui/cost-tracker.js";
import { SessionUsageState } from "../src/tui/session-usage.js";
import { buildUsageFooter } from "../src/tui/usage-footer.js";
import { renderQuestion, renderQuestionChoices } from "../src/tui/question.js";

const light = process.argv.includes("--light");
let activeTheme = light ? GOBIDGROUP_LIGHT : GOBIDGROUP_DARK;
let theme = makeTheme({} as TalosUiConfig, activeTheme);
const previewUsage = new SessionUsageState(new CostTracker(() => ({ inputCost: 0, outputCost: 0, totalCost: 0, known: false })));
previewUsage.cost.record("chatgpt/demo", { inputTokens: 12480, outputTokens: 2360, cacheReadTokens: 8000 }, true);
previewUsage.limits.set("chatgpt", { providerId: "chatgpt", capturedAt: Date.now(), windows: [
  { id: "primary", label: "Limite 5 ore", utilization: 0.25, resetAt: Date.now() + 3600000 },
  { id: "secondary", label: "Settimanale", utilization: 0.6, resetAt: Date.now() + 86400000 },
] });
const usageFooter = (width: number) => buildUsageFooter({ model: "chatgpt/demo", cwd: process.cwd(), width,
  cost: previewUsage.cost.snapshot() }, theme, previewUsage, "chatgpt");
const commandOptions = commandsByCategory().flatMap(group => group.commands.map(command => ({
  label: `/${command.name}`, key: command.name, value: command.name,
  detail: command.desc, hint: command.hint, group: group.label,
})));
const chat = (width: number): string[] => [
  ...renderUserMessage("Rendi il portale cliente più chiaro, con tutti i dettagli consultabili quando servono.", theme, width).trimEnd().split("\n"),
  ...renderAssistantSegment("Ho organizzato la navigazione e reso più leggibili i contenuti.", theme, width, activeTheme, "start", 1).trimEnd().split("\n"),
  theme.muted("  │ 3 file aggiornati · 6 controlli superati"),
  ...renderAssistantSegment("Le modifiche sono pronte. Puoi esaminarle con Ctrl+R.", theme, width, activeTheme, "final", 2).trimEnd().split("\n"),
];
const review = new ReviewStore();
const context = () => ({ cwd: "C:/projects/portale-cliente", model: "Modello dimostrativo",
  sessionId: "anteprima-locale", permissions: "normale", usage: "Esempio · input 12.480 · output 2.360",
  context: "Esempio · ~18.200 token stimati localmente", plan: "3/4 attività completate (dati dimostrativi)" });
review.begin("Rendere il portale cliente più chiaro: navigazione, accessibilità e verifica delle modifiche.");
const start = Date.now() - 75_000;
function operation(id: string, name: string, input: Record<string, unknown>, output: string, at: number, error = false) {
  review.record({ type: "tool_call", call: { type: "tool_call", id, name, input } }, at);
  review.record({ type: "tool_result", result: { type: "tool_result", callId: id, isError: error, output } }, at + 1300);
}
operation("read", "read_file", { path: "src/components/customer-panel.ts" }, "export const panel = {\n  title: 'Il tuo spazio',\n  sections: ['Attività', 'Documenti', 'Supporto']\n};", start);
operation("search", "grep", { pattern: "customer-panel", path: "src" }, "src/app.ts:18: import { panel } from './components/customer-panel';\nsrc/routes.ts:42: component: panel", start + 4000);
operation("edit", "edit_file", { path: "src/components/customer-panel.ts", old_string: "export const panel = {\n  title: 'Dashboard',\n  showAll: true\n};", new_string: "export const panel = {\n  title: 'Il tuo spazio',\n  sections: ['Attività', 'Documenti', 'Supporto'],\n  showDetails: 'on-demand'\n};" }, "modificato: src/components/customer-panel.ts", start + 9000);
operation("edit2", "edit_file", { path: "src/components/customer-panel.ts", old_string: "showDetails: 'on-demand'", new_string: "showDetails: 'on-demand',\n  accessible: true" }, "modificato: src/components/customer-panel.ts", start + 10_000);
operation("styles", "edit_file", { path: "src/styles/customer-panel.css", old_string: ".panel { gap: 0; }", new_string: ".panel { gap: 16px; }" }, "modificato: src/styles/customer-panel.css", start + 11_000);
operation("test", "bash", { command: "bun test ./test/customer-panel.test.ts" }, "customer-panel.test.ts\n  ✓ mostra il riepilogo\n  ✓ apre il dettaglio selezionato\n  ✓ conserva la selezione al resize\n\n3 pass · 0 fail", start + 17_000);
operation("lint", "bash", { command: "bun run lint" }, "src/routes.ts:42\n  La route 'customer' non ha un'etichetta accessibile.\n  Aggiungi aria-label al collegamento di navigazione.\n\n1 errore · 0 avvisi", start + 25_000, true);
const events: AgentEvent[] = [
  { type: "kingdom", phase: "vassal", slug: "accessibilità", state: "active", goal: "Verificare navigazione da tastiera e lettori di schermo" },
  { type: "kingdom", phase: "tool", slug: "accessibilità", callId: "qa", tool: "bash", state: "start", command: "bun test ./test/accessibility.test.ts", at: start + 30_000 },
  { type: "kingdom", phase: "tool", slug: "accessibilità", callId: "qa", tool: "bash", state: "ok", output: "Navigazione da tastiera: ok\nOrdine dei controlli: ok\nEtichette dei campi: ok", at: start + 34_000 },
  { type: "kingdom", phase: "say", slug: "accessibilità", text: "Navigazione e focus verificati. Le etichette dei campi sono leggibili.", at: start + 35_000 },
  { type: "kingdom", phase: "end", reports: [{ slug: "accessibilità", ok: true, rooms: 1, summary: "3 controlli superati." }] },
];
for (const event of events) review.record(event, start + 35_000);
review.finish();
review.record({ type: "kingdom", phase: "start", kingdomId: "preview-team", concurrency: 2, worktree: false,
  castles: [{ slug: "frontend", goal: "Migliorare navigazione e leggibilità", after: [] },
    { slug: "backend", goal: "Verificare errori API", after: [] },
    { slug: "qa", goal: "Verificare il risultato integrato", after: ["frontend", "backend"] }] });
for (const slug of ["frontend", "backend"]) review.record({ type: "kingdom", phase: "vassal", slug, state: "active" });
review.record({ type: "kingdom", phase: "tool", slug: "frontend", callId: "live", tool: "bash", state: "start", command: "bun test componenti", at: Date.now() });
review.recordActor("backend", { type: "status", label: "In attesa di conferma per il test API" });

if (process.argv.includes("--snapshots")) {
  const snapshots = [];
  for (const [width, height] of [[120, 38], [80, 24], [48, 18]] as const) {
    const question = "Preferisci applicare il nuovo colore soltanto al pulsante principale oppure a tutti i pulsanti della pagina?\nLa seconda scelta rende uniforme anche il resto dell'interfaccia.";
    snapshots.push({ name: `question-${width}`, width, height,
      lines: renderQuestion(question, theme, width).trimEnd().split("\n") });
    const questionView = renderQuestionChoices({ title: question,
      options: [{ label: "Solo il pulsante principale", detail: "" }, { label: "Tutti i pulsanti, comprese le pagine secondarie", detail: "" }],
      index: 0, offset: 0, columns: width, rows: height - 1, theme });
    for (const row of questionView.lines) if (terminalWidth(row) >= width) throw new Error("Domanda oltre il viewport");
    snapshots.push({ name: `question-choices-${width}`, width, height, lines: questionView.lines });
    const liveLines = previewLive(theme, width);
    for (const line of liveLines) {
      if (terminalWidth(line) >= width) throw new Error(`Frame live oltre il viewport: ${width} colonne`);
    }
    snapshots.push({ name: `live-${width}`, width, height: liveLines.length, lines: liveLines });
    const input = theme.chatText("› " + " ".repeat(Math.max(0, width - 5)));
    const conversation = chat(width);
    const footer = usageFooter(width);
    for (const row of footer) if (terminalWidth(row) >= width) throw new Error("Footer oltre il viewport");
    snapshots.push({ name: `usage-${width}`, width, height: footer.length, lines: footer });
    snapshots.push({ name: `chat-${width}`, width, height, lines: [
      ...buildTerminalHeader({ ...context(), width }, theme), ...conversation,
      ...Array.from({ length: Math.max(0, height - conversation.length - footer.length - 2) }, () => ""),
      ...footer, " " + input,
    ] });
    for (const query of ["", "review"]) {
      const options = filterOptions(commandOptions, query);
      snapshots.push({ name: `${query ? "search" : "help"}-${width}`, width, height, lines: renderSelector({
        title: "Comandi", options, index: 0, pageSize: pickerPageSize(height, true), columns: width,
        theme, query, totalCount: commandOptions.length, wide: true,
      }) });
    }
    snapshots.push({ name: `themes-${width}`, width, height, lines: renderSelector({
      title: "Aspetto", options: [GOBIDGROUP_DARK, GOBIDGROUP_LIGHT].map(spec => ({
        key: spec.name, label: spec.name, value: spec.name, detail: spec.mode === "dark" ? "Scuro" : "Chiaro",
      })), index: 0, currentKey: activeTheme.name, pageSize: 7, columns: width, theme,
    }) });
    const screen = new ReviewScreen(review, () => theme, context);
    snapshots.push({ name: `overview-${width}`, width, height, lines: screen.render(width, height) });
    screen.key("2", {});
    snapshots.push({ name: `activity-${width}`, width, height, lines: screen.render(width, height) });
    screen.key("3", {});
    snapshots.push({ name: `files-${width}`, width, height, lines: screen.render(width, height) });
    screen.key("", { name: "return" });
    snapshots.push({ name: `file-history-${width}`, width, height, lines: screen.render(width, height) });
    screen.key("", { name: "return" });
    snapshots.push({ name: `diff-${width}`, width, height, lines: screen.render(width, height) });
    screen.key("4", {});
    snapshots.push({ name: `team-${width}`, width, height, lines: screen.render(width, height) });
    screen.key("", { name: "down" }); screen.render(width, height);
    screen.key("", { name: "return" });
    snapshots.push({ name: `agent-${width}`, width, height, lines: screen.render(width, height) });
    screen.key("5", {});
    screen.render(width, height);
    screen.key("", { name: "return" });
    snapshots.push({ name: `error-${width}`, width, height, lines: screen.render(width, height) });
  }
  mkdirSync("output/cli-preview", { recursive: true });
  writeFileSync(`output/cli-preview/${light ? "light" : "dark"}.json`, JSON.stringify(snapshots, null, 2));
  console.log(`Frame salvati in output/cli-preview/${light ? "light" : "dark"}.json`);
} else if (!BottomInput.supported()) {
  console.log("Apri un terminale interattivo: bun scripts/preview-cli.ts\nPer i frame: bun scripts/preview-cli.ts --snapshots");
} else {
  const input: BottomInput = new BottomInput({ review,
    createReviewScreen: section => new ReviewScreen(review, () => theme, context, section),
    headerLines: () => buildTerminalHeader({ ...context(), width: process.stdout.columns || 100 }, theme),
    promptText: () => theme.accent("› "), composerStyle: text => theme.chatText(text),
    footerLines: () => usageFooter(process.stdout.columns || 80),
    statusStyle: theme.muted, boxStyle: theme.chatBorder,
    hint: () => "", completion: () => null,
    onSubmit: async line => {
      const command = line.trim();
      if (command === "/quit") { input.requestQuit(); return; }
      if (command === "/live") {
        input.write(previewLive(theme, process.stdout.columns || 80).join("\n"));
      } else if (command === "/theme") {
        const selected = await selectOption({ title: "Aspetto", ctl: input, theme,
          options: [GOBIDGROUP_DARK, GOBIDGROUP_LIGHT].map(spec => ({ key: spec.name, label: spec.name,
            detail: spec.mode === "dark" ? "Scuro" : "Chiaro", value: spec })),
          currentKey: activeTheme.name, terminalColumns: () => process.stdout.columns || 80,
        });
        if (selected) { activeTheme = selected.value; theme = makeTheme({} as TalosUiConfig, activeTheme); }
      } else if (command === "/help" || command === "/") {
        const selected = await selectOption({ title: "Comandi", options: commandOptions, ctl: input, theme,
          filterable: true, fullHeight: true, wide: true, terminalColumns: () => process.stdout.columns || 80,
        });
        if (selected?.value === "review") input.showReview();
        else if (selected) input.write(theme.muted(` Scelto ${selected.label} · anteprima, nessun comando eseguito.`));
      } else input.write(renderUserMessage(line, theme, process.stdout.columns || 80) +
        theme.muted("  Anteprima locale · Ctrl+R apre il registro dimostrativo."));
    },
    onReady: () => { input.write(chat(process.stdout.columns || 80).join("\n")); },
    onQuit: () => { process.stdin.pause(); },
  });
  await input.start();
}
