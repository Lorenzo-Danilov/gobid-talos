const MAX_FILES = 64;
const MAX_LINE = 2_000;
export const LIVE_FILE_LINES = 40;

export interface LiveFileText { readonly lines: readonly string[]; readonly total: number }
export interface LiveScriptText extends LiveFileText { readonly purpose?: string; readonly latest: boolean }
interface Frame { readonly object: boolean; readonly parent?: Frame; key: string; expectsKey: boolean; path?: string; purpose?: string }
interface Content { readonly owner: Frame; readonly script: boolean; lines: readonly string[]; partial: string; total: number }
type StringRole = "key" | "path" | "purpose" | "content" | "skip";

const PATH_KEYS = new Set(["path", "file_path"]);
const CONTENT_KEYS = new Set(["content", "new_string", "new_str", "file_text"]);
const SCRIPT_KEYS = new Set(["command", "code"]);
const ARGUMENT_KEYS = new Set(["args", "arguments", "parameters", "params", "input"]);
const ESCAPES: Readonly<Record<string, string>> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };

const isCallFrame = (frame: Frame): boolean => !frame.parent || !frame.parent.parent && ARGUMENT_KEYS.has(frame.parent.key);
const finishedWords = (text: string): string => text.slice(0, text.search(/\S*$/)).trimEnd();

export class FileContentStream {
  private frame: Frame | undefined;
  private readonly contents: Content[] = [];
  private role: StringRole | undefined;
  private value = "";
  private escaped = false;
  private unicode: string | undefined;

  push(chunk: string): void {
    let index = 0;
    while (index < chunk.length) {
      if (!this.role) { this.structure(chunk[index++]!); continue; }
      if (this.unicode !== undefined) {
        this.unicode += chunk[index++];
        if (this.unicode.length === 4) {
          if (/^[a-f\d]{4}$/i.test(this.unicode)) this.append(String.fromCharCode(parseInt(this.unicode, 16)));
          this.unicode = undefined;
        }
        continue;
      }
      if (this.escaped) {
        const char = chunk[index++]!;
        this.escaped = false;
        if (char === "u") this.unicode = ""; else this.append(ESCAPES[char] ?? char);
        continue;
      }
      const start = index;
      while (index < chunk.length && chunk[index] !== '"' && chunk[index] !== "\\") index++;
      if (index > start) this.append(chunk.slice(start, index));
      if (index >= chunk.length) return;
      if (chunk[index++] === "\\") this.escaped = true; else this.closeString();
    }
  }

  files(): ReadonlyMap<string, LiveFileText> {
    const found = new Map<string, LiveFileText>();
    for (const content of this.contents) {
      if (content.script) continue;
      let owner: Frame | undefined = content.owner;
      while (owner && owner.path === undefined) owner = owner.parent;
      if (owner?.path) found.set(owner.path, { lines: content.lines, total: content.total });
    }
    return found;
  }

  script(): LiveScriptText | undefined {
    const content = this.contents.findLast(item => item.script);
    if (!content) return undefined;
    const growing = finishedWords(content.partial), purpose = content.owner.purpose;
    return { lines: growing ? [...content.lines, growing] : content.lines, total: content.total + (growing ? 1 : 0),
      latest: this.contents.at(-1) === content, ...(purpose ? { purpose } : {}) };
  }

  private structure(char: string): void {
    const frame = this.frame;
    if (char === '"') this.openString();
    else if (char === "{" || char === "[") this.frame = { object: char === "{", key: "", expectsKey: char === "{", ...(frame ? { parent: frame } : {}) };
    else if (char === "}" || char === "]") this.frame = frame?.parent;
    else if (char === ":" && frame) frame.expectsKey = false;
    else if (char === "," && frame) frame.expectsKey = frame.object;
  }

  private openString(): void {
    const frame = this.frame;
    this.value = "";
    const call = frame?.object && !frame.expectsKey && isCallFrame(frame), script = Boolean(call && SCRIPT_KEYS.has(frame.key));
    this.role = !frame?.object ? "skip" : frame.expectsKey ? "key" : PATH_KEYS.has(frame.key) ? "path" : call && frame.key === "description" ? "purpose"
      : (script || CONTENT_KEYS.has(frame.key)) && this.contents.length < MAX_FILES ? "content" : "skip";
    if (this.role === "content") this.contents.push({ owner: frame!, script, lines: [], partial: "", total: 0 });
  }

  private closeString(): void {
    if (this.frame && this.role === "key") this.frame.key = this.value;
    if (this.frame && this.role === "path") this.frame.path = this.value;
    if (this.frame && this.role === "purpose") this.frame.purpose = this.value;
    if (this.role === "content" && this.contents.at(-1)!.partial) this.append("\n");
    this.role = undefined;
  }

  private append(text: string): void {
    if (this.role === "key" || this.role === "path" || this.role === "purpose") { if (this.value.length < MAX_LINE) this.value += text; return; }
    if (this.role !== "content") return;
    const content = this.contents.at(-1)!;
    const rows = text.split("\n");
    const last = rows.pop()!;
    if (rows.length) {
      const complete = [content.partial + rows[0]!, ...rows.slice(1)].map(row => row.slice(0, MAX_LINE));
      content.lines = [...content.lines, ...complete].slice(-LIVE_FILE_LINES);
      content.total += complete.length;
      content.partial = "";
    }
    const partial = content.partial + last;
    content.partial = content.script ? partial.slice(-MAX_LINE) : partial.slice(0, MAX_LINE);
  }
}
