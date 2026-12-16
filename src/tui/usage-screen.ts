import type { TerminalScreen, ScreenKey } from "./terminal-screen.js";
import type { TuiTheme } from "./branding.js";
import type { SessionUsageState } from "./session-usage.js";
import { fitLine, oneLine, terminalWidth } from "./terminal-text.js";
import { filterUsageBlocks, sessionUsageBlocks, providerUsageBlocks, modelUsageBlocks, type UsageBlock } from "./usage-content.js";
import { reviewButton } from "./review-style.js";
import { openRouterApiKey } from "../providers/openrouter-auth.js";
import { tr } from "./i18n.js";
import { emptyUsageHistory, readUsageHistory } from "./usage-history.js";
import { usageOverviewBlocks } from "./usage-overview.js";
import { bandRow, hintRow, ruleRow, themePanel } from "./panel-kit.js";

export interface RouterWallet {
  readonly key?: Readonly<Record<string, unknown>>;
  readonly credits?: Readonly<Record<string, unknown>>;
  readonly keyError?: string;
  readonly creditsError?: string;
  readonly at: number;
}

export async function readRouterWallet(env: NodeJS.ProcessEnv, fetcher: typeof fetch = fetch): Promise<RouterWallet> {
  const key = openRouterApiKey(env);
  const management = env["TALOS_OPENROUTER_MANAGEMENT_KEY"]?.trim();
  async function read(path: string, token: string | undefined): Promise<{ data?: Record<string, unknown>; error?: string }> {
    if (!token) return { error: tr("Credenziale non disponibile", "Credential unavailable") };
    try {
      const response = await fetcher(`https://openrouter.ai/api/v1/${path}`, {
        headers: { authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return { error: path === "credits" && (response.status === 401 || response.status === 403)
        ? tr("Saldo account: serve una management key", "Account balance requires a management key") : `HTTP ${response.status}` };
      const json = await response.json() as { data?: Record<string, unknown> };
      return json.data && typeof json.data === "object" ? { data: json.data } : { error: tr("Risposta non valida", "Invalid response") };
    } catch { return { error: tr("Connessione non disponibile o timeout", "Connection unavailable or timed out") }; }
  }
  const [info, credits] = await Promise.all([read("key", key ?? undefined), read("credits", management || key || undefined)]);
  return { key: info.data, credits: credits.data, keyError: info.error, creditsError: credits.error, at: Date.now() };
}

export class UsageScreen implements TerminalScreen {
  private section = 0;
  private hoveredTab = -1;
  private tabHits: { start: number; end: number }[] = [];
  private query = "";
  private offset = 0;
  private maxOffset = 0;
  private loading = false;
  private closed = false;
  private wallet?: RouterWallet;
  private history = emptyUsageHistory();
  private historyLoading = false;
  private readonly historyAbort = new AbortController();
  constructor(private readonly options: {
    state: Pick<SessionUsageState, "cost"> & Partial<Pick<SessionUsageState, "limits" | "incomplete" | "missing" | "unsaved">>; model: string; name: string; providers: readonly { id: string; label?: string }[];
    theme: TuiTheme; env: NodeJS.ProcessEnv; refresh: () => void; initialSection?: number; analytics?: boolean; sessionDirectory?: string;
    warnings?: () => readonly string[];
  }) { this.section = Math.max(0, Math.min(options.analytics ? 3 : 2, options.initialSection ?? 0)); void this.reload(); }
  private warningBlocks(t: TuiTheme): UsageBlock[] {
    const warnings = this.options.warnings?.() ?? [];
    return warnings.length ? [{ title: tr("Cosa consuma di più", "What uses the most"), rows: warnings.map(text => t.yellow("! " + text)) }] : [];
  }
  private async reload(): Promise<void> {
    const tasks: Promise<void>[] = [];
    if (this.options.analytics && this.options.sessionDirectory && !this.historyLoading) {
      this.historyLoading = true;
      tasks.push(readUsageHistory(this.options.sessionDirectory, this.historyAbort.signal, () => { if (!this.closed) this.options.refresh(); })
        .then(history => { this.history = history; })
        .catch(() => { this.history.incomplete = true; })
        .finally(() => { this.historyLoading = false; if (!this.closed) this.options.refresh(); }));
    }
    if (!this.loading && this.options.providers.some(provider => provider.id === "openrouter")) {
      this.loading = true;
      tasks.push(readRouterWallet(this.options.env).then(wallet => { this.wallet = wallet; })
        .finally(() => { this.loading = false; if (!this.closed) this.options.refresh(); }));
    }
    if (tasks.length) this.options.refresh();
    await Promise.all(tasks);
  }
  key(text: string, key: ScreenKey): "close" | void {
    if (key.name === "escape" || key.name === "return" || (key.ctrl && key.name === "c")) { this.closed = true; this.historyAbort.abort(); return "close"; }
    if (key.name === "f5" || (key.ctrl && key.name === "r")) { void this.reload(); return; }
    if (key.name === "tab" || key.name === "left" || key.name === "right") {
      const count = this.options.analytics ? 4 : 3;
      this.section = (this.section + (key.shift || key.name === "left" ? count - 1 : 1)) % count;
      this.offset = 0; this.query = ""; return;
    }
    if (key.name === "backspace") { this.query = Array.from(this.query).slice(0, -1).join(""); this.offset = 0; return; }
    if (key.ctrl && key.name === "u") { this.query = ""; this.offset = 0; return; }
    if (text && !key.ctrl && !key.meta && !key.name?.startsWith("page") && Array.from(text).every(c => c >= " " && c !== "\x7f")) {
      this.query += text; this.offset = 0; return;
    }
    if (key.name === "down") this.scroll(1);
    if (key.name === "up") this.scroll(-1);
    if (key.name === "pagedown") this.scroll(10);
    if (key.name === "pageup") this.scroll(-10);
    if (key.name === "home") this.offset = 0;
    if (key.name === "end") this.offset = this.maxOffset;
  }
  scroll(delta: number): void { this.offset = Math.max(0, Math.min(this.maxOffset, this.offset + delta)); }
  pointer(x: number, y: number, press: boolean): boolean {
    const index = y === 2 ? this.tabHits.findIndex(hit => x >= hit.start && x < hit.end) : -1;
    const changed = this.hoveredTab !== index;
    this.hoveredTab = index;
    if (press && index >= 0) { this.section = index; this.offset = 0; this.query = ""; return true; }
    return changed;
  }
  render(width: number, height: number): readonly string[] {
    const { state, theme: t } = this.options;
    const snapshot = state.cost.snapshot(this.options.model);
    const w = Math.max(1, width - 5);
    const titles = this.options.analytics
      ? [tr("Panoramica", "Overview"), tr("Consumi", "Usage"), "Provider", tr("Modelli", "Models")]
      : [tr("Sessione", "Session"), "Provider", tr("Modelli", "Models")];
    const contentWidth = Math.max(1, w - 2);
    const selected = this.section - (this.options.analytics ? 1 : 0);
    const blocks = selected < 0 ? usageOverviewBlocks(this.history, contentWidth, t, this.historyLoading)
      : selected === 0 ? [...sessionUsageBlocks(snapshot, contentWidth, t, !!(state.incomplete || state.missing || state.unsaved)),
        ...this.warningBlocks(t)]
      : selected === 1 ? providerUsageBlocks(this.options.providers, state.limits, this.wallet, this.loading, contentWidth, t)
      : modelUsageBlocks(snapshot, contentWidth, t);
    const filtered = filterUsageBlocks(blocks, this.query);
    const rows: string[] = [];
    for (const block of filtered) {
      if (rows.length) rows.push("", t.dark("─".repeat(Math.min(w, 72))));
      if (block.title) rows.push(t.silver(t.bold(oneLine(block.title))));
      rows.push(...block.rows.map(text => "  " + text));
    }
    if (!rows.length) rows.push(t.dim(tr("Nessun risultato in questa sezione.", "No results in this section.")));
    const bodyHeight = Math.max(0, height - 8);
    this.maxOffset = Math.max(0, rows.length - bodyHeight);
    this.offset = Math.min(this.offset, this.maxOffset);
    const palette = themePanel(t), divider = "  " + ruleRow(palette, w);
    const body = Array.from({ length: bodyHeight }, (_, index) => {
      const row = rows[this.offset + index];
      return row === undefined ? "" : "  " + fitLine(row, w);
    });
    let position = 2;
    this.tabHits = [];
    const tabs = titles.map((title, index) => {
      const label = " " + title + " ";
      this.tabHits.push({ start: position, end: position + terminalWidth(label) });
      position += terminalWidth(label) + 1;
      return reviewButton(label, this.section === index, this.hoveredTab === index, themePanel(this.options.theme));
    }).join(" ");
    return [
      "  " + bandRow(palette, w, "/usage", oneLine(this.options.name)),
      divider,
      "  " + fitLine(tabs, w),
      "  " + fitLine(this.query ? t.silver("/ " + this.query + "▏") : t.dim(tr("/ Cerca nella sezione", "/ Search this section")), w),
      divider,
      ...body,
      divider,
      "  " + t.dim(fitLine(titles[this.section] + ` · ${filtered.length}/${blocks.length} · ${rows.length ? this.offset + 1 : 0}–${Math.min(rows.length, this.offset + bodyHeight)}/${rows.length}`, w)),
      "  " + hintRow(palette, w, tr("Tab / ←→ sezioni · ↑↓ scorri · F5 aggiorna · Esc chiudi", "Tab / ←→ sections · ↑↓ scroll · F5 refresh · Esc close")),
    ].slice(0, height);
  }
}
