const RAW_TEXT = ["script", "style", "noscript", "template", "textarea", "title"];
const ALWAYS_DROP = ["head", "svg", "iframe", "object", "canvas", "math", "select"];
const CHROME = ["nav", "aside", "footer", "form", "dialog"];
const BLOCK = new Set(["p", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article", "main", "header", "br", "hr", "table",
  "ul", "ol", "dl", "dt", "dd", "pre", "blockquote", "figure", "figcaption", "details", "summary"]);

const NAMED: Readonly<Record<string, string>> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’",
  sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„", laquo: "«", raquo: "»", lsaquo: "‹", rsaquo: "›", bull: "•", middot: "·",
  copy: "©", reg: "®", trade: "™", euro: "€", pound: "£", yen: "¥", cent: "¢", sect: "§", para: "¶", deg: "°", plusmn: "±",
  times: "×", divide: "÷", micro: "µ", frac12: "½", frac14: "¼", frac34: "¾", sup2: "²", sup3: "³", larr: "←", rarr: "→",
  uarr: "↑", darr: "↓", harr: "↔", rArr: "⇒", lArr: "⇐", le: "≤", ge: "≥", ne: "≠", asymp: "≈", infin: "∞", minus: "−",
  prime: "′", Prime: "″", dagger: "†", ensp: " ", emsp: " ", thinsp: " ", zwnj: "", zwj: "", shy: "", iexcl: "¡", iquest: "¿",
  agrave: "à", aacute: "á", acirc: "â", atilde: "ã", auml: "ä", aring: "å", aelig: "æ", ccedil: "ç", egrave: "è", eacute: "é",
  ecirc: "ê", euml: "ë", igrave: "ì", iacute: "í", icirc: "î", iuml: "ï", ntilde: "ñ", ograve: "ò", oacute: "ó", ocirc: "ô",
  otilde: "õ", ouml: "ö", oslash: "ø", ugrave: "ù", uacute: "ú", ucirc: "û", uuml: "ü", yacute: "ý", yuml: "ÿ", szlig: "ß",
  Agrave: "À", Aacute: "Á", Acirc: "Â", Auml: "Ä", Ccedil: "Ç", Egrave: "È", Eacute: "É", Ecirc: "Ê", Igrave: "Ì", Iacute: "Í",
  Ntilde: "Ñ", Ograve: "Ò", Oacute: "Ó", Ouml: "Ö", Ugrave: "Ù", Uacute: "Ú", Uuml: "Ü",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/g, (whole, name: string) => {
    if (name[0] !== "#") return NAMED[name] ?? NAMED[name.toLowerCase()] ?? whole;
    const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    if (code === 0 || code > 0x10ffff || code >= 0xd800 && code <= 0xdfff) return "\uFFFD";
    return String.fromCodePoint(code);
  });
}

function dropElements(html: string, tags: readonly string[], raw: boolean): string {
  const open = new RegExp(`<(${tags.join("|")})(?=[\\s/>])[^<>]*>`, "gi");
  const parts: string[] = [];
  const unclosed = new Set<string>();
  let at = 0, match: RegExpExecArray | null;
  while ((match = open.exec(html))) {
    parts.push(html.slice(at, match.index));
    const tag = match[1]!.toLowerCase();
    let end = html.length;
    if (match[0].endsWith("/>") || unclosed.has(tag)) end = open.lastIndex;
    else if (raw) {
      const close = new RegExp(`</${tag}\\s*>`, "gi"); close.lastIndex = open.lastIndex;
      if (close.exec(html)) end = close.lastIndex;
    } else {
      const scan = new RegExp(`<(/?)${tag}(?=[\\s/>])[^<>]*>`, "gi"); scan.lastIndex = open.lastIndex;
      let depth = 1, step: RegExpExecArray | null;
      while ((step = scan.exec(html))) { depth += step[1] ? -1 : step[0].endsWith("/>") ? 0 : 1; if (!depth) { end = scan.lastIndex; break; } }
      if (depth) { end = open.lastIndex; unclosed.add(tag); }
    }
    at = end; open.lastIndex = end;
  }
  if (!parts.length) return html;
  parts.push(html.slice(at));
  return parts.join(" ");
}

function mainRegion(html: string): string | undefined {
  for (const tag of ["main", "article"]) {
    const open = new RegExp(`<${tag}(?=[\\s>])[^<>]*>`, "i").exec(html);
    if (!open) continue;
    const close = new RegExp(`</${tag}\\s*>`, "gi"); close.lastIndex = open.index + open[0].length;
    let end = -1, step: RegExpExecArray | null;
    while ((step = close.exec(html))) end = step.index;
    if (end >= 0) return html.slice(open.index + open[0].length, end);
  }
  return undefined;
}

function stripTags(html: string): string {
  const text = html.replace(/<!--[\s\S]*?(?:-->|$)|<(\/?)([A-Za-z][\w:-]*)[^<>]*>|<![^<>]*>/g, (_whole, close: string, name?: string) => {
    if (!name) return " ";
    const tag = name.toLowerCase();
    if (tag === "li") return close ? " " : "\n- ";
    return BLOCK.has(tag) && (close || tag === "br" || tag === "hr") ? "\n" : " ";
  });
  return decodeEntities(text).replace(/[ \t\f\v\r\u00a0]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function htmlToText(html: string): string {
  return stripTags(dropElements(dropElements(html, RAW_TEXT, true), ALWAYS_DROP, false));
}

export interface PageText { readonly text: string; readonly extracted: boolean; readonly fullChars: number }

export function pageText(html: string, full = false): PageText {
  const base = dropElements(dropElements(html, RAW_TEXT, true), ALWAYS_DROP, false);
  const whole = stripTags(base);
  if (full) return { text: whole, extracted: false, fullChars: whole.length };
  const region = mainRegion(base);
  const main = stripTags(dropElements(region ?? base, CHROME, false));
  const useful = main.length < whole.length && main.length >= 200 && main.length >= whole.length * 0.15;
  return useful ? { text: main, extracted: true, fullChars: whole.length } : { text: whole, extracted: false, fullChars: whole.length };
}
