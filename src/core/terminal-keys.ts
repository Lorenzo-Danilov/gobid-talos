export type KeyEffect = "text" | "submit" | "erase" | "reset" | "clear" | "neutral" | "edit";
export interface TerminalStep { readonly data: string; readonly effect: KeyEffect; readonly label: string }

const ARROWS: Readonly<Record<string, string>> = { up: "A", down: "B", right: "C", left: "D", home: "H", end: "F" };
const SPECIAL: Readonly<Record<string, string>> = {
  escape: "\x1b", tab: "\t", "shift+tab": "\x1b[Z", delete: "\x1b[3~", insert: "\x1b[2~", pageup: "\x1b[5~", pagedown: "\x1b[6~",
  f1: "\x1bOP", f2: "\x1bOQ", f3: "\x1bOR", f4: "\x1bOS", f5: "\x1b[15~", f6: "\x1b[17~", f7: "\x1b[18~", f8: "\x1b[19~",
  f9: "\x1b[20~", f10: "\x1b[21~", f11: "\x1b[23~", f12: "\x1b[24~",
};
const CONTROL: Readonly<Record<string, KeyEffect>> = { c: "reset", u: "clear", d: "neutral", l: "neutral", z: "neutral", j: "submit", m: "submit", o: "submit", h: "erase" };

export const KEY_NAMES = "enter, space, backspace, " + [...Object.keys(ARROWS), ...Object.keys(SPECIAL)].join(", ") + ", ctrl+a ... ctrl+z";

export function keyStep(raw: string, applicationCursor: boolean): TerminalStep | undefined {
  const label = raw.trim().toLowerCase().replace(/^control\+/, "ctrl+").replace(/^esc$/, "escape").replace(/^return$/, "enter");
  if (label === "enter") return { data: "\r", effect: "submit", label };
  if (label === "space") return { data: " ", effect: "text", label };
  if (label === "backspace") return { data: "\x7f", effect: "erase", label };
  if (Object.hasOwn(ARROWS, label)) return { data: (applicationCursor ? "\x1bO" : "\x1b[") + ARROWS[label], effect: "edit", label };
  if (Object.hasOwn(SPECIAL, label)) return { data: SPECIAL[label]!, effect: "edit", label };
  const control = /^ctrl\+([a-z])$/.exec(label)?.[1];
  return control ? { data: String.fromCharCode(control.charCodeAt(0) - 96), effect: CONTROL[control] ?? "edit", label } : undefined;
}

export function textSteps(text: string): readonly TerminalStep[] | undefined {
  const normalized = text.replace(/\r\n?/g, "\n");
  if (/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(normalized)) return undefined;
  return normalized.split(/([\n\t])/).filter(Boolean).map(part => part === "\n" ? { data: "\r", effect: "submit" as const, label: "enter" }
    : part === "\t" ? { data: "\t", effect: "edit" as const, label: "tab" } : { data: part, effect: "text" as const, label: part });
}

export interface InputLine { readonly text: string; readonly uncertain: boolean }
export interface PlannedInput {
  readonly line: InputLine;
  readonly commands: readonly string[];
  readonly submits: boolean;
  readonly uncertain: boolean;
  readonly unseenEdit: boolean;
}

export function planInput(start: InputLine, steps: readonly TerminalStep[]): PlannedInput {
  let text = start.text, uncertain = start.uncertain, fresh = "", edited = false, unseenEdit = false, submits = false, everUncertain = uncertain;
  const commands: string[] = [];
  const collect = (): void => { for (const value of [text, fresh]) if (value.trim()) commands.push(value); };
  for (const step of steps) {
    if (step.effect === "text") { text += step.data; fresh += step.data; }
    else if (step.effect === "submit") {
      collect();
      submits = true; unseenEdit ||= edited; text = ""; fresh = ""; uncertain = step.label === "ctrl+o"; edited = uncertain;
    } else if (step.effect === "reset") { collect(); text = ""; fresh = ""; uncertain = false; edited = false; }
    else if (step.effect === "clear" && !uncertain) { collect(); text = ""; fresh = ""; }
    else if (step.effect === "erase" && !uncertain && text) { collect(); text = [...text].slice(0, -1).join(""); fresh = [...fresh].slice(0, -1).join(""); }
    else if (step.effect === "neutral" && !uncertain && !text) continue;
    else { uncertain = true; edited = true; }
    everUncertain ||= uncertain;
  }
  collect();
  return { line: { text, uncertain }, commands: [...new Set(commands)], submits, uncertain: everUncertain, unseenEdit };
}

export class TypedLines {
  private current = "";
  private carry = "";
  private lines: readonly string[] = [];

  push(data: string): void {
    const text = this.carry + data, open = /\x1b(?:\[[0-?]*[ -/]*)?$/.exec(text);
    this.carry = open ? open[0] : "";
    for (const char of (open ? text.slice(0, open.index) : text).replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|O.|.)/gs, "")) {
      if (char === "\r" || char === "\n") this.commit();
      else if (char === "\x7f" || char === "\b") this.current = [...this.current].slice(0, -1).join("");
      else if (char === "\x15" || char === "\x03") this.current = "";
      else if (char >= " ") this.current = (this.current + char).slice(-4096);
    }
  }

  all(): readonly string[] { this.commit(); return this.lines; }

  private commit(): void {
    if (this.current) this.lines = [...this.lines.filter(line => line !== this.current), this.current].slice(-50);
    this.current = "";
  }
}
