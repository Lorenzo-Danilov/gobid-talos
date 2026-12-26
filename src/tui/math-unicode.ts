import { ACCENTS, BINARY, BLACKBOARD, CLOSERS, FUNCTIONS, IGNORED, INTEGRALS, LARGE, NEGATED, OPENERS, ORDINARY, PLAIN_FONTS, RELATIONS, SCRIPT, SPACES, TEXT_FONTS, VULGAR, scriptText } from "./math-symbols.js";
import { above, beside, boxWidth, fenced, framed, grid, line, rooted, stackedFraction, type MathBox } from "./math-box.js";

type Kind = "ord" | "op" | "limits" | "bin" | "sign" | "rel" | "open" | "close" | "punct" | "frac" | "space";
interface Item { readonly box: MathBox; readonly kind: Kind }
class Unsupported extends Error {}

const MAX_SOURCE = 4000, MAX_DEPTH = 24;
const TOKEN = /\\[A-Za-z]+\*?|\\[^A-Za-z]|:=|\d+(?:[.,]\d+)*|\s+|[^]/gu;
const MATRICES: Readonly<Record<string, readonly [string, string]>> = { matrix: ["", ""], smallmatrix: ["", ""], array: ["", ""], pmatrix: ["(", ")"], bmatrix: ["[", "]"], Bmatrix: ["{", "}"], vmatrix: ["|", "|"], Vmatrix: ["‖", "‖"] };
const ALIGNED = /^(?:equation|align|aligned|gather|gathered|split)\*?$/;
const UNARY_AFTER: ReadonlySet<Kind> = new Set<Kind>(["bin", "sign", "rel", "open", "punct", "op", "limits"]);
const item = (text: string, kind: Kind = "ord"): Item => ({ box: line(text), kind });
const plain = (box: MathBox): string => box.rows.join("");

export const isMathEnvironment = (name: string): boolean => name === "cases" || ALIGNED.test(name) || Object.hasOwn(MATRICES, name);

function gap(before: Item, after: Item, tight: boolean): string {
  const a = before.kind, b = after.kind;
  if (a === "space" || b === "space" || a === "sign" || a === "open" || b === "close" || b === "punct") return "";
  if (a === "bin" || a === "rel" || b === "bin" || b === "rel" || a === "punct") return tight ? "" : " ";
  if (a === "op" || a === "limits") return b === "open" ? "" : " ";
  return b === "op" || b === "limits" || a === "frac" || b === "frac" ? " " : "";
}

class MathParser {
  private tokens: readonly string[];
  private at = 0;
  private depth = 0;
  constructor(source: string, private display: boolean) { this.tokens = source.match(TOKEN) ?? []; }

  parse(): MathBox {
    const box = this.table(() => this.at >= this.tokens.length, "aligned");
    if (this.at < this.tokens.length) throw new Unsupported();
    return box;
  }

  private peek(): string | undefined { return this.tokens[this.at]; }
  private skipSpaces(): void { while (/^\s/.test(this.peek() ?? "")) this.at++; }

  private text(read: () => Item): string {
    const display = this.display;
    this.display = false;
    try { return plain(read().box); } finally { this.display = display; }
  }

  private row(ends: (token: string) => boolean, tight = false): Item {
    if (++this.depth > MAX_DEPTH) throw new Unsupported();
    let items: readonly Item[] = [], bars = 0;
    for (let token = this.peek(); token !== undefined && !ends(token); token = this.peek()) {
      const read = this.item(tight);
      if (!read) continue;
      const previous = items.at(-1), text = plain(read.box);
      const bar = read.kind === "ord" && /^\|/.test(text);
      const unary = read.kind === "bin" && /^[+−±∓]$/.test(text) && (!previous || UNARY_AFTER.has(previous.kind));
      items = [...items, bar ? { ...read, kind: bars++ % 2 ? "close" : "open" } : unary ? { ...read, kind: "sign" } : read];
    }
    this.depth--;
    const parts = items.flatMap((entry, index) => index ? [line(gap(items[index - 1]!, entry, tight)), entry.box] : [entry.box]);
    return { box: beside(parts), kind: items.length === 1 ? items[0]!.kind : "ord" };
  }

  private group(tight = false): Item {
    this.skipSpaces();
    const token = this.peek();
    if (token === undefined || /^(?:\}|&|\\\\|\^|_)$/.test(token)) throw new Unsupported();
    if (token === "{") {
      this.at++;
      const body = this.row(next => next === "}", tight);
      this.expect("}");
      return ["punct", "bin", "rel"].includes(body.kind) ? { ...body, kind: "ord" } : body;
    }
    if (/^\d\d/.test(token)) this.tokens = [...this.tokens.slice(0, this.at), token[0]!, token.slice(1), ...this.tokens.slice(this.at + 1)];
    return this.atom(tight) ?? this.group(tight);
  }

  private expect(token: string): void {
    this.skipSpaces();
    if (this.peek() !== token) throw new Unsupported();
    this.at++;
  }

  private raw(): string {
    this.expect("{");
    let text = "";
    for (let token = this.peek(); token !== "}"; token = this.peek()) {
      if (token === undefined || token === "{" || token === "$" || /^\\[^ %&#_]/.test(token)) throw new Unsupported();
      text += token.replace(/^\\/, "").replace(/\s+/g, " ");
      this.at++;
    }
    this.at++;
    return text;
  }

  private item(tight: boolean): Item | undefined {
    const base = /^[\^_]$/.test(this.peek()!) ? item("") : this.atom(tight);
    if (!base) return undefined;
    let sup = "", sub = "", primes = "";
    for (;;) {
      const mark = this.at;
      this.skipSpaces();
      const token = this.peek();
      if (token === "'") { primes += "′"; this.at++; continue; }
      if (token === "\\limits" || token === "\\nolimits") { this.at++; continue; }
      if (token !== "^" && token !== "_") { this.at = mark; break; }
      if (token === "^" ? sup : sub) throw new Unsupported();
      this.at++;
      const text = this.text(() => this.group(true));
      if (token === "^") sup = text; else sub = text;
    }
    if (!sup && !sub && !primes) return base;
    if (base.kind === "limits" && this.display && !primes)
      return { box: above([...(sup ? [line(sup)] : []), base.box, ...(sub ? [line(sub)] : [])], sup ? 1 : 0), kind: base.kind };
    const high = primes + scriptText(sup, "sup"), low = scriptText(sub, "sub");
    const inner = base.kind === "frac" ? fenced("(", base.box, ")")! : base.box, kind = base.kind === "frac" ? "ord" : base.kind;
    if (inner.rows.length === 1) return { box: line(inner.rows[0] + low + high), kind };
    return { box: beside([inner, { base: inner.base, rows: inner.rows.map((_, at) => at === 0 ? high : at === inner.rows.length - 1 ? low : "") }]), kind };
  }

  private atom(tight: boolean): Item | undefined {
    const token = this.tokens[this.at]!;
    if (token === "{") return this.group(tight);
    this.at++;
    if (token === "~") return item(" ", "space");
    if (/^\s/.test(token)) return undefined;
    if (token.startsWith("\\")) return this.command(token.slice(1), tight);
    if (/^[}&^_$#%]$/.test(token)) throw new Unsupported();
    if (token === "+" || token === "*") return item(token, "bin");
    if (token === "-") return item("−", "bin");
    if (/^(?:=|<|>|:=)$/.test(token)) return item(token, "rel");
    if (/^[,;:]$/.test(token)) return item(token, "punct");
    if (/^[([]$/.test(token)) return item(token, "open");
    if (/^[)\]!]$/.test(token)) return item(token, "close");
    return item(token);
  }

  private command(name: string, tight: boolean): Item | undefined {
    if (IGNORED.has(name)) return undefined;
    const space = SPACES.get(name);
    if (space !== undefined) return space ? item(space, "space") : undefined;
    const ordinary = ORDINARY.get(name);
    if (ordinary) return item(ordinary);
    const relation = RELATIONS.get(name);
    if (relation) return item(relation, "rel");
    const binary = BINARY.get(name);
    if (binary) return item(name === "bmod" && tight ? " mod " : binary, "bin");
    const large = LARGE.get(name);
    if (large) return item(large, "limits");
    const integral = INTEGRALS.get(name);
    if (integral || FUNCTIONS.has(name)) return item(integral ?? name, "op");
    if (name === "|") return item("‖");
    const open = OPENERS.get(name), close = CLOSERS.get(name);
    if (open || close) return item(open ?? close!, open ? "open" : "close");
    const accent = ACCENTS.get(name);
    if (accent) return this.accent(name, accent);
    if (PLAIN_FONTS.has(name)) return this.group(tight);
    if (TEXT_FONTS.has(name)) return item(this.raw());
    if (name === "operatorname" || name === "operatorname*") return item(this.raw().trim(), "op");
    if (name === "mathbb" || name === "mathcal" || name === "mathscr") {
      const map = name === "mathbb" ? BLACKBOARD : SCRIPT, body = this.text(() => this.group(true));
      return item([...body].map(char => map.get(char) ?? char).join(""));
    }
    switch (name) {
      case "frac": case "dfrac": case "tfrac": case "cfrac": return this.fraction();
      case "sqrt": return this.root();
      case "binom": case "dbinom": case "tbinom": return this.binomial();
      case "left": return this.delimited(tight);
      case "begin": return this.environment();
      case "boxed": { const body = this.group(tight); return this.display ? { box: framed(body.box), kind: "ord" } : body; }
      case "pmod": return item(` (mod ${this.text(() => this.group(true))})`, "space");
      case "not": {
        const negated = NEGATED.get(this.text(() => this.group(true)));
        if (!negated) throw new Unsupported();
        return item(negated, "rel");
      }
      case "tag": return item(`    (${this.raw()})`, "space");
      case "label": this.raw(); return undefined;
      default: throw new Unsupported();
    }
  }

  private accent(name: string, mark: string): Item {
    const body = [...this.text(() => this.group(true))];
    if (!body.length || body.length > 1 && !/^(?:over|under)line$/.test(name)) throw new Unsupported();
    return item(body.map(char => char + mark).join(""));
  }

  private fraction(): Item {
    const top = this.group(), bottom = this.group();
    if (this.display) return { box: stackedFraction(top.box, bottom.box), kind: "ord" };
    const high = plain(top.box), low = plain(bottom.box), vulgar = VULGAR.get(`${high}/${low}`);
    if (vulgar) return item(vulgar);
    const numerator = top.kind !== "frac" && /^[\p{L}\p{N}\p{M}.,′∂]+$/u.test(high) ? high : `(${high})`;
    const denominator = bottom.kind !== "frac" && /^(?:\d+(?:[.,]\d+)*|∂?\p{L}\p{M}*[′\p{No}\p{Lm}]*)$/u.test(low) ? low : `(${low})`;
    return item(`${numerator}/${denominator}`, "frac");
  }

  private root(): Item {
    this.skipSpaces();
    let index = "";
    if (this.peek() === "[") {
      this.at++;
      index = this.text(() => this.row(token => token === "]", true));
      this.expect("]");
    }
    const body = this.group(), small = index === "2" ? "" : scriptText(index, "sup");
    if (small.startsWith("^")) throw new Unsupported();
    if (body.box.rows.length > 1) return { box: rooted(small, body.box), kind: "ord" };
    const text = plain(body.box), sign = index === "3" ? "∛" : index === "4" ? "∜" : small + "√";
    return item(sign + (/^(?:\d+|\p{L})$/u.test(text) ? text : `(${text})`));
  }

  private binomial(): Item {
    const top = this.group(), bottom = this.group();
    if (!this.display) return item(`C(${plain(top.box)}, ${plain(bottom.box)})`);
    return { box: fenced("(", above([top.box, bottom.box], 0), ")")!, kind: "ord" };
  }

  private delimiter(): string {
    this.skipSpaces();
    const token = this.tokens[this.at++] ?? "", name = token.replace(/^\\/, "");
    if (token === ".") return "";
    const mark = token === "|" || token === "\\vert" ? "|" : token === "\\|" || token === "\\Vert" ? "‖" : OPENERS.get(name) ?? CLOSERS.get(name);
    if (!mark) throw new Unsupported();
    return mark;
  }

  private delimited(tight: boolean): Item {
    const open = this.delimiter(), body = this.row(token => token === "\\right" || token === "\\middle", tight);
    this.expect("\\right");
    const box = fenced(open, body.box, this.delimiter());
    if (!box) throw new Unsupported();
    return { box, kind: "ord" };
  }

  private environment(): Item {
    const name = this.raw();
    if (!isMathEnvironment(name) || name === "array" && !/^[lcr| ]*$/.test(this.raw())) throw new Unsupported();
    const box = this.table(() => this.peek() === "\\end", name);
    this.expect("\\end");
    if (this.raw() !== name) throw new Unsupported();
    return { box, kind: "ord" };
  }

  private table(done: () => boolean, name: string): MathBox {
    let cells: readonly (readonly MathBox[])[] = [[]];
    const ends = (token: string): boolean => /^(?:&|\\\\|\\end|\})$/.test(token);
    for (;;) {
      cells = [...cells.slice(0, -1), [...cells.at(-1)!, this.row(ends).box]];
      if (done()) break;
      const token = this.tokens[this.at++];
      if (token === "\\\\") cells = [...cells, []];
      else if (token !== "&") throw new Unsupported();
    }
    const rows = cells.filter(row => row.some(box => boxWidth(box) > 0));
    if (!rows.length) return line("");
    const matrix = Object.hasOwn(MATRICES, name), cases = name === "cases";
    const [open, close] = cases ? ["{", ""] as const : MATRICES[name] ?? ["", ""] as const;
    if (this.display) {
      const body = grid(rows, matrix || cases ? 2 : 1, column => matrix ? "center" : cases || column % 2 ? "left" : "right");
      const spaced = open ? beside([line(" "), body, line(close ? " " : "")].map((part, index) => index === 1 ? part : { ...part, base: 0 })) : body;
      const box = fenced(open, open ? { ...spaced, base: body.base } : body, close);
      if (!box) throw new Unsupported();
      return box;
    }
    const texts = rows.map(row => row.map(box => plain(box).trim()));
    const separator = !matrix ? cases ? " " : "" : texts.some(row => row.some(text => text.includes(" "))) ? ", " : " ";
    const joined = texts.map(row => matrix || cases ? row.join(separator) : row.reduce((left, right) => left && right ? left + " " + right : left + right));
    return line(open + (cases ? " " : "") + joined.join("; ") + close);
  }
}

function build(source: string, display: boolean): MathBox | undefined {
  if (source.length > MAX_SOURCE || /[\u{10000}-\u{10ffff}]/u.test(source)) return undefined;
  try {
    const box = new MathParser(source.trim(), display).parse();
    return boxWidth(box) ? box : undefined;
  } catch (error) {
    if (error instanceof Unsupported) return undefined;
    throw error;
  }
}

export function inlineMath(source: string): string | undefined {
  const box = build(source, false);
  return box && plain(box).trim();
}

export function displayMath(source: string, width: number): readonly string[] | undefined {
  const box = build(source, true);
  return box && boxWidth(box) <= width ? box.rows.map(row => row.trimEnd()) : undefined;
}
