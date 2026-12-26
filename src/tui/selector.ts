import {renderProjectTrustPanel} from "./project-trust-panel.js";
import type {HookPermissionPrompt} from "../core/types.js";
import * as readline from "node:readline";
import { settingSegments } from "./setting-segments.js";
import { stdin, stdout } from "node:process";
import { PassThrough } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { tr } from "./i18n.js";
import { leaveInstantFrame } from "./instant-frame.js";
import { mouseEnabled } from "./ui-preferences.js";
import { SelectorMouseInput, selectorMouseIndex, selectorOverlayTop } from "./selector-mouse.js";
import type { TuiTheme } from "./branding.js";
import { fitLine, oneLine, padLine, plainText, terminalWidth, wrapText } from "./terminal-text.js";
import { renderQuestionChoices } from "./question.js";
import { renderSettingsPicker, settingsDetailLines } from "./settings-picker.js";
import { renderPermissionPanel, type PermissionOptionRange } from "./permission-panel.js";
import { renderSessionPicker, sessionPickerLayout, type SessionPickerHit } from "./session-picker.js";
import { renderModelPicker, type ModelPickerHit } from "./model-picker.js";
import { commandDetailPage, renderCommandPanel, type CommandHit } from "./command-panel.js";
import { renderCompactPanel } from "./compact-panel.js";
import { draftHoldsPermission, TypeAheadGuard, waitForDraft, type DraftControl } from "./permission-hold.js";
import { linearSelect, type LinearDialog } from "./linear-select.js";
import { withDialog } from "./screen-loan.js";

const LONG_LIST = 8;

export interface SelectOption<T> {
  readonly key?: string;
  readonly label: string;
  readonly detail: string;
  readonly group?: string;
  readonly section?: string;
  readonly hint?: string;
  readonly note?: string;
  readonly value: T;
  readonly age?: string;
  readonly alwaysVisible?: boolean;
  readonly enterOnly?: boolean;
  readonly tone?: "action" | "success" | "error";
  readonly modelInfo?: {
    readonly context?: number;
    readonly reasoning?: boolean;
    readonly cost: Readonly<Record<string, number>>;
  };
}

interface SelectorControl extends DraftControl {
  pause(): void;
  resume(): void;
  write(text: string): void;
  setOverlay(lines: string[] | null): void;
  reserveOverlay?(reserved: boolean): void;
  redraw?(): void;
  readonly linear?: LinearDialog;
}

export interface SelectorOptions<T> {
  readonly banner?: (columns: number, rows: number) => readonly string[];
  readonly onHighlight?: (option: SelectOption<T> | undefined) => void;
  readonly signal?: AbortSignal;
  readonly title: string;
  readonly projectTrust?: {cwd: string; resources: readonly string[]};
  readonly hint?: string;
  readonly options: readonly SelectOption<T>[];
  readonly refreshOptions?: () => readonly SelectOption<T>[];
  readonly current?: T;
  readonly currentKey?: string;
  readonly initialKey?: string;
  readonly onCycleMode?: () => SelectOption<T> | undefined;
  readonly theme: TuiTheme;
  readonly wide?: boolean;
  readonly question?: boolean;
  readonly permission?: boolean;
  readonly permissionPrompt?: HookPermissionPrompt;
  readonly permissionText?: boolean;
  readonly permissionFolders?: readonly string[];
  readonly selectedDetailsOnly?: boolean;
  readonly striped?: boolean;
  readonly coloredRows?: boolean;
  readonly accentRows?: boolean;
  readonly labelRatio?: number;
  readonly initialQuery?: string;
  readonly onQueryChange?: (query: string) => void;
  readonly mouse?: boolean;
  readonly initialDetails?: boolean;
  readonly sessionList?: boolean;
  readonly sessionComfy?: boolean;
  readonly sessionFocus?: number;
  readonly sessionControls?: {
    readonly buttons: readonly { label: string; option?: SelectOption<T> }[];
    readonly archive: (option: SelectOption<T>) => SelectOption<T> | undefined;
    readonly pin?: (option: SelectOption<T>) => SelectOption<T> | undefined;
    readonly preview?: (option: SelectOption<T>) => readonly string[];
    readonly subscribe?: (redraw: () => void) => () => void;
  };
  readonly modelList?: boolean;
  readonly modelControls?: {
    readonly connect?: SelectOption<T>;
    readonly isFavorite?: (option: SelectOption<T>) => boolean;
    readonly onFavorite?: (option: SelectOption<T>) => void;
    readonly efforts?: (option: SelectOption<T>) => readonly string[];
    readonly effort?: (option: SelectOption<T>) => string;
    readonly onEffort?: (option: SelectOption<T>, effort: string) => void;
  };
  readonly rowControls?: {
    values(option: SelectOption<T>): readonly string[];
    current(option: SelectOption<T>): string;
    label?(value: string): string;
    change(option: SelectOption<T>, value: string, signal?: AbortSignal): void | Promise<void>;
  };
  readonly settingsList?: boolean;
  readonly controlError?: string;
  readonly commandList?: boolean;
  readonly messageView?: boolean;
  readonly searchPlaceholder?: string;
}

export interface SelectorRenderOptions<T> extends SelectorOptions<T> {
  readonly index: number;
  readonly pageSize: number;
  readonly columns: number;
  readonly query?: string;
  readonly totalCount?: number;
  readonly details?: boolean;
  readonly detailOffset?: number;
  readonly rows?: number;
}

export function pickerPageSize(rows: number, fullHeight = false): number {
  const available = Math.max(1, Math.floor(rows) - 6);
  return Math.min(available, fullHeight ? 26 : 7);
}

function searchable(text: string): string {
  return plainText(text).normalize("NFD").replace(/\p{Mark}/gu, "").toLowerCase();
}

export function filterOptions<T extends { label: string; detail: string; group?: string; hint?: string; alwaysVisible?: boolean }>(
  options: readonly T[], query: string,
): readonly T[] {
  const terms = searchable(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return options;
  return options.filter(option => {
    if (option.alwaysVisible) return true;
    const hay = searchable(`${option.label} ${option.detail} ${option.group ?? ""} ${option.hint ?? ""}`);
    return terms.every(term => hay.includes(term));
  });
}

export function isCurrent<T>(option: SelectOption<T>, current: T | undefined, currentKey?: string): boolean {
  if (currentKey !== undefined) return (option.key ?? String(option.value)) === currentKey;
  return current !== undefined && option.value === current;
}

function selectorWidth(columns: number, wide?: boolean): number {
  return Math.max(1, Math.min(wide ? 120 : 96, columns - 2));
}

export function bannerLines<T>(opts: SelectorOptions<T>, columns: number, rows: number): readonly string[] {
  return (opts.banner?.(columns, rows) ?? []).slice(0, Math.max(0, rows - 14));
}

export function optionDetailLines<T>(opts: SelectorOptions<T>, option: SelectOption<T> | undefined, width: number): string[] {
  if (!option) return [];
  if (opts.messageView) return wrapText(option.detail, width, true);
  if (opts.commandList) return [
    ...(option.label !== opts.title ? wrapText(option.label, width) : []),
    ...(option.hint ? wrapText(option.hint, width) : []),
    ...(option.group ? wrapText(option.group, width) : []),
    ...wrapText(option.detail, width, true),
    ...(option.note ? ["", ...wrapText(option.note, width, true)] : []),
  ];
  if (opts.sessionList && opts.sessionControls?.preview)
    return opts.sessionControls.preview(option).flatMap(line => wrapText(line, width, true));
  return [
    ...wrapText(opts.title, width, true),
    ...(opts.hint ? wrapText(opts.hint, width, true) : []),
    ...wrapText(`${option.label}${option.hint ? ` ${option.hint}` : ""}`, width),
    ...(option.group ? wrapText(option.group, width) : []),
    ...wrapText(option.detail, width, true),
  ];
}

export function renderSelector<T>(opts: SelectorRenderOptions<T>, hits?: CommandHit[]): string[] {
  if (opts.projectTrust) return renderProjectTrustPanel({...opts.projectTrust, index: opts.index, options: opts.options, columns: opts.columns, rows: opts.rows ?? 24, theme: opts.theme});
  if (opts.commandList) return renderCommandPanel(opts, hits);
  if (opts.settingsList) return renderSettingsPicker(opts);
  if (opts.permission) return renderPermissionPanel({ title: opts.title, command: opts.hint ?? "", plainText: opts.permissionText, options: opts.options,
    index: opts.index, columns: opts.columns, rows: opts.rows ?? 24, theme: opts.theme, details: opts.details, offset: opts.detailOffset }).lines;
  if (opts.modelList && !opts.details) return renderModelPicker(opts);
  if (opts.sessionList && !opts.details) return renderSessionPicker(opts);
  return renderCompactPanel(opts, selectorWidth(opts.columns, opts.wide));
}

const pendingClose = new WeakMap<SelectorControl, ReturnType<typeof setImmediate>>();
function closeSelectorSoon(ctl: SelectorControl): void {
  const previous = pendingClose.get(ctl); if (previous) clearImmediate(previous);
  pendingClose.set(ctl, setImmediate(() => { pendingClose.delete(ctl); ctl.setOverlay(null); }));
}
export function selectorClosed(): Promise<void> { return new Promise(resolve => { setImmediate(resolve); }); }
function claimSelector(ctl: SelectorControl): void {
  const pending = pendingClose.get(ctl);
  if (pending) { clearImmediate(pending); pendingClose.delete(ctl); }
}

type SelectorRequest<T> = SelectorOptions<T> & {
  readonly ctl: SelectorControl;
  readonly terminalColumns: () => number;
  readonly filterable?: boolean;
  readonly fullHeight?: boolean;
};

export function selectOption<T>(opts: SelectorRequest<T>): Promise<SelectOption<T> | null> {
  return withDialog(opts.ctl, opts.signal, () => openSelector(opts));
}

async function openSelector<T>(opts: SelectorRequest<T>): Promise<SelectOption<T> | null> {
  if (opts.signal?.aborted) return null;
  if (opts.ctl.linear) return linearSelect(opts, opts.ctl.linear);
  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== "function") {
    opts.ctl.write(opts.theme.bold(`\n ${opts.title}\n`));
    if (opts.hint) opts.ctl.write(` ${opts.hint}\n`);
    for (const option of opts.options) {
      const mark = isCurrent(option, opts.current, opts.currentKey) ? "●" : " ";
      opts.ctl.write(` ${mark} ${option.label}${option.hint ? ` ${option.hint}` : ""} · ${option.detail}\n`);
    }
    return null;
  }

  if (opts.permission && draftHoldsPermission(opts.ctl)) {
    await waitForDraft(opts.ctl, opts.signal);
    if (opts.signal?.aborted) return null;
  }
  leaveInstantFrame();
  claimSelector(opts.ctl);
  const filterable = opts.filterable ?? Boolean(opts.commandList && !opts.messageView && opts.options.length > LONG_LIST);
  const keys = new PassThrough();
  readline.emitKeypressEvents(keys);
  let query = opts.initialQuery ?? "";
  let sourceOptions = opts.refreshOptions?.() ?? opts.options;
  let filtered = filterOptions(sourceOptions, query);
  let index = Math.max(0, opts.initialKey !== undefined
    ? filtered.findIndex(option => (option.key ?? String(option.value)) === opts.initialKey)
    : filtered.findIndex(option => isCurrent(option, opts.current, opts.currentKey)));
  let details = opts.initialDetails === true;
  let detailOffset = 0;
  let questionOffset = 0;
  let questionView: ReturnType<typeof renderQuestionChoices> | undefined;
  let modelHits: ModelPickerHit<T>[] = [];
  let commandHits: CommandHit[] = [];
  let sessionHits: SessionPickerHit[] = [];
  let sessionFocus = -1, sessionComfy = false;
  const modelLayout = { headerRows: 3 };
  let permissionView: ReturnType<typeof renderPermissionPanel> | undefined;
  const typeAhead = new TypeAheadGuard();
  let renderedRows = 0;
  let controlError = "";
  const wasRaw = stdin.isRaw;
  const wasPaused = stdin.isPaused();
  const pageSize = () => opts.commandList ? Math.max(1, (stdout.rows || 24) - 8 - bannerLines(opts, opts.terminalColumns(), stdout.rows || 24).length) : opts.settingsList ? Math.max(1, (stdout.rows || 24) - 9) : opts.modelList ? Math.max(1, (stdout.rows || 24) - 13)
    : opts.sessionList ? details ? Math.max(1, (stdout.rows || 24) - 6) : sessionPickerLayout(stdout.rows || 24, Number.MAX_SAFE_INTEGER, sessionComfy).pageSize : pickerPageSize(stdout.rows || 24, opts.fullHeight);
  const detailMax = () => opts.settingsList ? Math.max(0, settingsDetailLines({ ...opts, index, pageSize: pageSize(), columns: opts.terminalColumns() }, Math.max(1, opts.terminalColumns() - 4)).length - pageSize()) : opts.permission ? permissionView?.maxOffset ?? 0 : opts.commandList ? Math.max(0, optionDetailLines(opts, filtered[index], Math.max(1, opts.terminalColumns() - 5)).length - commandDetailPage(stdout.rows || 24, bannerLines(opts, opts.terminalColumns(), stdout.rows || 24).length, opts.messageView)) : Math.max(0, optionDetailLines(opts, filtered[index], opts.sessionList ? Math.max(1, opts.terminalColumns() - 4) : selectorWidth(opts.terminalColumns(), opts.wide) - 2).length - pageSize());
  const applyFilter = (): void => {
    const previous = filtered[index];
    filtered = filterOptions(sourceOptions, query);
    const previousKey = previous ? previous.key ?? String(previous.value) : undefined;
    const kept = previous ? filtered.indexOf(previous) : 0;
    index = Math.max(0, kept >= 0 || previous?.key === undefined ? kept : filtered.findIndex(option => option.key === previousKey));
    details = false;
    detailOffset = 0;
  };
  let activePointerModes = "";
  const pointerModes = (modes: string): void => {
    if (opts.mouse === false || !mouseEnabled() || modes === activePointerModes) return;
    activePointerModes = modes;
    stdout.write(modes);
  };
  const draw = (): void => {
    opts.onHighlight?.(filtered[index]);
    opts.ctl.reserveOverlay?.(Boolean(opts.question || opts.permission));
    if (opts.question) {
      questionView = renderQuestionChoices({ title: opts.title, options: filtered, index, offset: questionOffset,
        columns: opts.terminalColumns(), rows: Math.max(5, (stdout.rows || 24) - 1), theme: opts.theme });
      questionOffset = questionView.offset;
      renderedRows = questionView.lines.length;
      opts.ctl.setOverlay(questionView.lines);
      pointerModes("\x1b[?1000h\x1b[?1006h\x1b[?1004h");
      return;
    }
    if (opts.permission) {
      permissionView = renderPermissionPanel({ title: opts.title, command: opts.hint ?? "", plainText: opts.permissionText, prompt: opts.permissionPrompt, folders: opts.permissionFolders, options: filtered,
        index, columns: opts.terminalColumns(), rows: stdout.rows || 24, theme: opts.theme, details, offset: detailOffset });
      detailOffset = Math.min(detailOffset, permissionView.maxOffset);
      renderedRows = permissionView.lines.length;
      opts.ctl.setOverlay(permissionView.lines);
      pointerModes("\x1b[?1000h\x1b[?1006h\x1b[?1004h");
      return;
    }
    if (opts.modelList && !details && opts.modelControls) {
      modelHits = [];
      const lines = renderModelPicker({ ...opts, options: filtered, index, pageSize: pageSize(),
        columns: opts.terminalColumns(), query, totalCount: sourceOptions.length, rows: stdout.rows || 24 }, modelHits, modelLayout);
      renderedRows = lines.length;
      opts.ctl.setOverlay(lines);
      pointerModes("\x1b[?1000h\x1b[?1006h\x1b[?1004h");
      return;
    }
    if (opts.sessionList && details) {
      const width = Math.max(1, opts.terminalColumns() - 4), body = Math.max(1, (stdout.rows || 24) - 6);
      const content = optionDetailLines(opts, filtered[index], width);
      detailOffset = Math.min(detailOffset, Math.max(0, content.length - body));
      const line = (text: string) => "  " + fitLine(text, width);
      const lines = [line(opts.theme.bold(tr("Anteprima della conversazione", "Conversation preview"))), "",
        ...Array.from({ length: body }, (_, i) => line(opts.theme.silver(content[detailOffset + i] ?? ""))),
        line(opts.theme.muted(`${detailOffset + 1}/${Math.max(1, content.length)}`)),
        line(opts.theme.muted(tr("Ctrl+T / Esc elenco · Invio riprendi · ↑↓ scorri", "Ctrl+T / Esc list · Enter resume · ↑↓ scroll"))), ""];
      renderedRows = lines.length; opts.ctl.setOverlay(lines);
      pointerModes("\x1b[?1000h\x1b[?1006h\x1b[?1004h");
      return;
    }
    if (opts.sessionList && !details) {
      sessionHits = [];
      const lines = renderSessionPicker({ ...opts, options: filtered, index, pageSize: pageSize(), columns: opts.terminalColumns(),
        query, totalCount: sourceOptions.length, rows: stdout.rows || 24, sessionFocus, sessionComfy }, sessionHits);
      renderedRows = lines.length; opts.ctl.setOverlay(lines);
      pointerModes("\x1b[?1000h\x1b[?1006h\x1b[?1004h");
      return;
    }
    detailOffset = Math.min(detailOffset, detailMax());
    commandHits = [];
    const lines = renderSelector({ ...opts, controlError, options: filtered, index,
      pageSize: pageSize(), columns: opts.terminalColumns(), query: filterable ? query : undefined,
      totalCount: sourceOptions.length, details, detailOffset, rows: stdout.rows || 24,
    }, commandHits);
    renderedRows = lines.length;
    opts.ctl.setOverlay(lines);
    pointerModes("\x1b[?1000h\x1b[?1006h\x1b[?1004h");
  };

  return new Promise(resolve => {
    let settled = false;
    const changes = new AbortController(), changeSignal = AbortSignal.any([changes.signal, ...(opts.signal ? [opts.signal] : [])]);
    let pendingChange = Promise.resolve();
    const applyRow = (option: SelectOption<T>, value: string) => {
      pendingChange = pendingChange.then(async () => { if (!settled) await opts.rowControls?.change(option, value, changeSignal); })
        .then(() => { controlError = ""; if (!settled) draw(); })
        .catch(error => { controlError = String(error instanceof Error ? error.message : error); if (!settled) draw(); });
    };
    let refreshTimer: ReturnType<typeof setInterval> | undefined;
    let terminalFocused = true;
    let sourceSnapshot = JSON.stringify(sourceOptions);
    const unsubscribe = opts.sessionControls?.subscribe?.(() => { if (!settled) draw(); });
    const cleanup = (value: SelectOption<T> | null): void => {
      if (settled) return;
      unsubscribe?.();
      changes.abort();
      settled = true; clearInterval(refreshTimer);
      opts.signal?.removeEventListener("abort", abort);
      stdin.off("data", onData);
      decoder.dispose();
      keys.off("keypress", onKeypress);
      keys.destroy();
      if (opts.mouse !== false) stdout.write("\x1b[?1000l\x1b[?1003l\x1b[?1006l\x1b[?1004l");
      stdout.off("resize", draw);
      stdin.setRawMode(Boolean(wasRaw));
      if (wasPaused) stdin.pause();
      closeSelectorSoon(opts.ctl);
      opts.ctl.resume();
      resolve(value);
    };
    const decoder = new SelectorMouseInput((data) => { if (!settled) keys.write(data); }, (event) => {
      if (opts.mouse === false || !event.press || settled) return;
      if (opts.modelList && opts.modelControls && !details && event.button & 32) return;
      if (event.button === 64 || event.button === 65) {
        onKeypress("", { name: event.button === 64 ? "up" : "down" });
        return;
      }
      if (event.button !== 0) return;
      if (opts.permission && permissionView) {
        const top = selectorOverlayTop(stdout.rows || 24, renderedRows);
        const hit = (permissionView.optionRanges as readonly PermissionOptionRange[]).find(range => event.y - top >= range.start && event.y - top < range.end
          && (range.x0 === undefined || event.x >= range.x0 && event.x < (range.x1 ?? range.x0)))?.index ?? -1;
        if (event.x < 2 || event.x > opts.terminalColumns() - 1 || hit < 0 || event.y - top >= renderedRows) return;
        if (index === hit) cleanup(filtered[hit] ?? null); else { index = hit; draw(); }
        return;
      }
      if (details) return;
      if (opts.modelControls && opts.modelList) {
        const row = event.y - selectorOverlayTop(stdout.rows || 24, renderedRows);
        const target = modelHits.find(hit => hit.row === row && event.x >= hit.start && event.x <= hit.end);
        if (target?.option) { cleanup(target.option); return; }
        if (target?.index !== undefined) {
          if (index === target.index) cleanup(filtered[index] ?? null);
          else { index = target.index; draw(); }
          return;
        }
        if (target?.effort !== undefined && filtered[index]) { opts.modelControls.onEffort?.(filtered[index]!, target.effort); draw(); }
        return;
      }
      if (opts.question && questionView) {
        const top = selectorOverlayTop(stdout.rows || 24, renderedRows);
        const row = event.y - top - 1;
        if (event.x < 1 || event.x > opts.terminalColumns() || row < 0 || row >= questionView.pageSize) return;
        const bodyRow = row + questionView.offset;
        const hit = questionView.ranges.findIndex(range => bodyRow >= range.start && bodyRow < range.end);
        if (hit >= 0) { index = hit; draw(); }
        return;
      }
      if (opts.sessionList && details) return;
      if (opts.sessionList && !details) {
        const top = selectorOverlayTop(stdout.rows || 24, renderedRows);
        const hit = sessionHits.find(hit => hit.row === event.y - top && event.x >= hit.start && event.x <= hit.end);
        if (hit) {
          const target = opts.sessionControls?.buttons[hit.button]?.option;
          if (target) cleanup(target);
          return;
        }
      }
      if (opts.commandList) {
        const row = event.y - selectorOverlayTop(stdout.rows || 24, renderedRows), column = event.x - 1;
        const targets = commandHits.filter(target => target.row === row);
        const segment = targets.find(target => target.value !== undefined && column >= target.start! && column < target.end!);
        if (segment && filtered[segment.index]) { applyRow(filtered[segment.index]!, segment.value!); draw(); return; }
        const target = targets.find(item => item.value === undefined && column >= (item.start ?? 0) && column < (item.end ?? Infinity));
        if (!target) return;
        if (index !== target.index) { index = target.index; draw(); return; }
        if (opts.rowControls && filtered[index] && opts.rowControls.values(filtered[index]!).length) { draw(); return; }
        cleanup(filtered[index] ?? null);
        return;
      }
      const hit = selectorMouseIndex({ y: event.y, x: event.x, rows: stdout.rows || 24,
        columns: opts.modelList || opts.settingsList || opts.sessionList ? Math.max(1, opts.terminalColumns() - 2) : selectorWidth(opts.terminalColumns(), opts.wide), renderedRows,
        headerRows: opts.modelList && opts.modelControls ? modelLayout.headerRows : opts.sessionList && !details ? sessionPickerLayout(stdout.rows || 24, pageSize(), sessionComfy).headerRows : opts.commandList ? 4 + bannerLines(opts, opts.terminalColumns(), stdout.rows || 24).length : opts.modelList || opts.settingsList ? 4 : 1,
        rowHeight: opts.sessionList && !details ? sessionPickerLayout(stdout.rows || 24, pageSize(), sessionComfy).rowHeight : 1,
        count: filtered.length, index, pageSize: pageSize() });
      if (hit === null) return;
      if (opts.rowControls && index === hit && filtered[hit]) {
        const option = filtered[hit]!;
        const values = opts.rowControls.values(option);
        if (values.length) {
          const width = selectorWidth(opts.terminalColumns(), opts.commandList || opts.wide);
          const maxLabel = Math.max(0, ...filtered.map(item => terminalWidth(oneLine(item.label))));
          const contentWidth = Math.max(1, width - 4);
          const labelWidth = width < 38 ? contentWidth : Math.min(maxLabel, Math.max(10, Math.floor(contentWidth * Math.max(.3, Math.min(.9, opts.labelRatio ?? .48)))));
          const prefixWidth = labelWidth + 5;
          const segments = settingSegments(values, opts.rowControls.current(option), Math.max(1, width - prefixWidth), opts.theme, opts.rowControls.label);
          const relativeX = event.x - 2 - prefixWidth;
          const segment = segments.hits.find(target => relativeX >= target.start && relativeX < target.end);
          if (segment) applyRow(option, segment.value);
          draw(); return;
        }
      }
      if (index === hit) cleanup(filtered[hit] ?? null);
      else { index = hit; draw(); }
    }, focused => {
      const regained = focused && !terminalFocused;
      terminalFocused = focused;
      if (regained && !settled) { draw(); opts.ctl.redraw?.(); }
    });
    const utf8 = new StringDecoder("utf8");
    const onData = (data: Buffer | string): void => decoder.push(typeof data === "string" ? data : utf8.write(data));
    const onKeypress = (chunk: string, key: readline.Key): void => {
      if (opts.messageView) {
        if (["escape", "return", "enter"].includes(key.name ?? "") || chunk === "q" || key.ctrl && key.name === "c") { cleanup(null); return; }
        if (key.name === "tab") return;
      }
      if (opts.permission && typeAhead.active && !key.ctrl && (key.name === "return" || key.name === "enter" || key.name === "tab" || chunk?.length === 1 && chunk >= " " && chunk !== "\x7f")) {
        if (key.name !== "return" && key.name !== "enter" && key.name !== "tab") typeAhead.typed();
        return;
      }
      if (key.shift && key.name === "tab" && opts.onCycleMode) {
        const selected = opts.onCycleMode();
        if (selected) cleanup(selected);
        else draw();
        return;
      }
      if (opts.modelList && opts.modelControls) {
        if (key.ctrl && (key.name === "a" || key.name === "p") && opts.modelControls.connect) { cleanup(opts.modelControls.connect); return; }
        if (key.ctrl && key.name === "f" && opts.modelControls.onFavorite) {
          if (filtered[index]) { opts.modelControls.onFavorite(filtered[index]!); draw(); }
          return;
        }
        if (key.name === "tab") return;
        if ((key.name === "left" || key.name === "right") && !details && opts.modelControls.efforts) {
          const option = filtered[index];
          if (!option) return;
          const levels = opts.modelControls.efforts(option);
          const position = levels.indexOf(opts.modelControls.effort?.(option) ?? "");
          const next = levels[Math.max(0, Math.min(levels.length - 1, position + (key.name === "left" ? -1 : 1)))];
          if (next !== undefined) opts.modelControls.onEffort?.(option, next);
          draw(); return;
        }
      }
      if (opts.sessionList && opts.sessionControls) {
        if (key.ctrl && key.name === "a" && filtered[index]) { const target = opts.sessionControls.archive(filtered[index]!); if (target) cleanup(target); return; }
        if (key.ctrl && key.name === "f" && filtered[index] && opts.sessionControls.pin) { const target = opts.sessionControls.pin(filtered[index]!); if (target) cleanup(target); return; }
        if (key.ctrl && key.name === "t") { details = !details; detailOffset = 0; sessionFocus = -1; draw(); return; }
        if (key.ctrl && key.name === "o") { sessionComfy = !sessionComfy; draw(); return; }
        const buttons = opts.sessionControls.buttons;
        if (key.name === "tab" && !details) {
          const available = buttons.map((b, i) => b.option ? i : -1).filter(i => i >= 0);
          const all = [-1, ...available], position = all.indexOf(sessionFocus);
          sessionFocus = all[(position + (key.shift ? all.length - 1 : 1)) % all.length]!; draw(); return;
        }
        if (sessionFocus >= 0 && !details) {
          if (key.name === "return") { const target = buttons[sessionFocus]?.option; if (target) cleanup(target); return; }
          if (key.name === "left" || key.name === "right") { const target = buttons[sessionFocus]?.option; if (target) cleanup(target); return; }
          if (key.name === "down" || key.name === "escape") { sessionFocus = -1; draw(); return; }
        }
      }
      if (opts.rowControls && !details && (key.name === "left" || key.name === "right") && filtered[index]) {
        const option = filtered[index]!;
        const values = opts.rowControls.values(option);
        const current = Math.max(0, values.indexOf(opts.rowControls.current(option)));
        const next = Math.max(0, Math.min(values.length - 1, current + (key.name === "left" ? -1 : 1)));
        if (values[next] !== undefined && next !== current) applyRow(option, values[next]!);
        draw(); return;
      }
      if (opts.permission && !opts.permissionPrompt && !key.ctrl && !key.meta && /^[1-9]$/.test(chunk ?? "")) {
        const option = filtered[Number(chunk) - 1];
        if (!option) return;
        if (option.enterOnly) { index = Number(chunk) - 1; details = false; draw(); }
        else cleanup(option);
        return;
      }
      if (opts.permission && !details && (key.name === "left" || key.name === "right") && filtered.length) {
        index = Math.max(0, Math.min(filtered.length - 1, index + (key.name === "left" ? -1 : 1)));
        draw(); return;
      }
      if (key.name === "return") {
        if (opts.rowControls && !details && filtered[index] && opts.rowControls.values(filtered[index]!).length) { draw(); return; }
        cleanup(filtered[index] ?? null); return;
      }
      if (key.ctrl && key.name === "c") { cleanup(null); return; }
      if (key.name === "escape") {
        if (details) { details = false; draw(); }
        else cleanup(null);
        return;
      }
      if (opts.question && questionView) {
        const page = questionView.pageSize;
        if (key.name === "pageup") questionOffset = Math.max(0, questionOffset - page);
        else if (key.name === "pagedown") questionOffset = Math.min(questionView.maxOffset, questionOffset + page);
        else if (key.name === "home") { index = 0; questionOffset = 0; }
        else if (key.name === "end") { index = Math.max(0, filtered.length - 1); questionOffset = questionView.maxOffset; }
        else if (key.name === "up" || key.name === "down" || key.name === "tab") {
          const delta = key.name === "up" || key.shift ? -1 : 1;
          const next = Math.max(0, Math.min(filtered.length - 1, index + delta));
          if (next === index && delta < 0) questionOffset = Math.max(0, questionOffset - 1);
          else {
            index = next;
            const range = questionView.ranges[index];
            if (range && (range.start < questionOffset || range.end > questionOffset + page)) questionOffset = range.start;
          }
        } else return;
        draw();
        return;
      }
      if (key.name === "tab" && filtered.length) {
        details = !details;
        detailOffset = 0;
        draw();
        return;
      }
      const moves: Record<string, number> = { down: 1, up: -1, pagedown: pageSize(), pageup: -pageSize() };
      const name = key.ctrl && key.name === "n" ? "down" : key.ctrl && key.name === "p" ? "up" : key.name ?? "";
      const delta = moves[name];
      if (delta !== undefined || name === "home" || name === "end") {
        const max = details ? detailMax() : Math.max(0, filtered.length - 1);
        const pos = details ? detailOffset : index;
        const next = name === "home" ? 0 : name === "end" ? max : Math.max(0, Math.min(max, pos + (delta ?? 0)));
        if (details) detailOffset = next;
        else index = next;
        draw();
        return;
      }
      if (filterable) {
        if (key.name === "backspace") query = Array.from(query).slice(0, -1).join("");
        else if (key.ctrl && key.name === "u") query = "";
        else if (!key.ctrl && !key.meta && typeof chunk === "string" && chunk && !/[\x00-\x1f\x7f-\x9f]/.test(chunk)) query += chunk;
        else return;
        applyFilter();
        opts.onQueryChange?.(query);
        draw();
      } else if (key.name === "q") cleanup(null);
      else if (opts.permission && chunk?.length === 1 && chunk >= " " && !key.ctrl && !key.meta) typeAhead.typed();
    };

    const abort = (): void => cleanup(null);
    opts.ctl.pause();
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
    keys.on("keypress", onKeypress);
    stdout.on("resize", draw);
    opts.signal?.addEventListener("abort", abort, { once: true });
    if (opts.signal?.aborted) abort(); else {
      draw();
      if (opts.refreshOptions) {
        refreshTimer = setInterval(() => {
          if (settled) return;
          try {
            const next = opts.refreshOptions!(), snapshot = JSON.stringify(next);
            if (snapshot === sourceSnapshot) return;
            sourceOptions = next; sourceSnapshot = snapshot; applyFilter(); draw();
          } catch { cleanup(null); }
        }, 500);
        refreshTimer.unref();
      }
    }
  });
}
