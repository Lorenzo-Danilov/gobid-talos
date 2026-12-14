import { test } from "node:test";
import assert from "node:assert/strict";
import { buildConfig } from "../src/core/config.js";
import { makeTheme } from "../src/tui/branding.js";
import { renderMarkdown } from "../src/tui/markdown.js";
import { highlightCode } from "../src/tui/code-highlight.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const cfg = buildConfig({ cwd: process.cwd(), env: { TALOS_NO_GLOBAL_CONFIG: "1" } as NodeJS.ProcessEnv });
const theme = makeTheme(cfg.ui);

function plain(lines: readonly string[]): string {
  return lines.join("\n").replace(/\x1b\[[0-9;]*m/g, "");
}

test("markdown: renderizza heading, liste e inline code", () => {
  const out = plain(renderMarkdown("# Titolo\n\n- item con `codice`\n1. step", { width: 60, theme }));

  assert.match(out, /Titolo/);
  assert.doesNotMatch(out, /▌|# Titolo/);
  assert.match(out, /• item con codice/);
  assert.match(out, /1\. step/);
});

test("markdown: grassetto e link rimangono integri quando vanno a capo", () => {
  const rows = renderMarkdown("**Una frase importante molto lunga che continua** e [documentazione](https://example.com/a-long-path).", { width: 22, theme });
  const text = plainText(rows.join("\n"));
  assert.doesNotMatch(text, /\*\*|https:|\[documentazione\]/);
  assert.match(text, /importante/);
  assert.ok(rows.every(row => terminalWidth(row) <= 22));
  assert.match(rows.join("\n"), /\x1b\]8;;https:\/\/example.com\/a-long-path/);
  assert.ok(rows.filter(row => /\x1b\[1m/.test(row)).length >= 2);
});

test("markdown: tabelle allineate, pipe escape e fallback su terminale stretto", () => {
  const table = "| Misura | Risultato |\n| --- | ---: |\n| Passaggi del modello | 25 |\n| Tool `a\\|b` | 42 |";
  for (const width of [16, 32, 60, 100]) {
    const rows = renderMarkdown(table, { width, theme });
    const text = plainText(rows.join("\n"));
    assert.match(text, /25/);
    assert.match(text, /42/);
    assert.doesNotMatch(text, /---:|\| Misura/);
    assert.ok(rows.every(row => terminalWidth(row) <= width), `${width}: ${text}`);
  }
});

test("markdown: liste annidate e numeri lunghi rispettano il margine", () => {
  const rows = renderMarkdown("10. Un passaggio numerato che occupa più righe\n    - Sottoelemento molto lungo con **testo importante**", { width: 24, theme });
  assert.ok(rows.every(row => terminalWidth(row) <= 24));
  assert.match(plainText(rows.join("\n")), /\n    • Sottoelemento/);
});

test("markdown: CJK e grassetto dentro le tabelle rispettano le celle", () => {
  const rows = renderMarkdown("| Voce | Valore |\n| --- | --- |\n| **你好你好你好** | é |", { width: 22, theme });
  assert.ok(rows.every(row => terminalWidth(row) <= 22));
  assert.doesNotMatch(plainText(rows.join("\n")), /\*\*/);
});

test("markdown: il testo normale non crea rettangoli di sfondo", () => {
  const rendered = renderMarkdown("Una risposta normale su due righe.\nSeconda riga.", {
    width: 80,
    theme,
  }).join("\n");
  assert.doesNotMatch(rendered, /\x1b\[48;/);
});

test("markdown: renderizza code block con label linguaggio", () => {
  const out = plain(renderMarkdown("```ts\nconst x = 1\n```", { width: 50, theme }));

  assert.match(out, /ts/);
  assert.match(out, /const x = 1/);
});

test("markdown: renderizza mermaid flowchart come view a nodi/archi", () => {
  const out = plain(renderMarkdown("```mermaid\ngraph TD\nA[Inizio]-->B[Fine]\n```", { width: 50, theme }));

  assert.match(out, /mermaid · flowchart/);
  assert.match(out, /│ +Inizio +│/);
  assert.match(out, /│ +Fine +│/);
  assert.match(out, /▼/);
});

test("markdown: mermaid troppo largo diventa una scaletta leggibile, mai sorgente grezzo", () => {
  const source = ["flowchart TD",
    "    A[\"Altra sessione Talos<br/>workspace_sessions action=send\"] --> B[(\"Inbox condivisa<br/>della cartella\")]",
    "    B --> C[\"watchWorkspaceInbox<br/>onPending\"]", "    B --> F[\"Ciclo dell'agente<br/>pending()\"]",
    "    F --> G[\"workspaceMessageText<br/>PEER_MESSAGE_HEADING + JSON\"]", "    F --> I[\"evento workspace_message\"]",
    "    G --> H[(\"Cronologia della sessione<br/>messaggio role=user\")]", "    G --> M[\"Modello<br/>dati di collaborazione\"]",
    "    H --> K[\"Resume / ridisegno\"]", "    K --> L{\"peerMessageFromText<br/>riconosce l'intestazione?\"}",
    "    L -- sì --> N[\"peerMessageCard\"]", "    L -- no --> O[\"renderUserMessage\"]",
    "    classDef grigio fill:#2b2b2b,stroke:#666,color:#aaa", "    class N grigio"].join("\n");
  const out = plain(renderMarkdown("```mermaid\n" + source + "\n```", { width: 60, theme }));
  assert.doesNotMatch(out, /<br|\[\(|\["|classDef/);
  assert.match(out, /│ Inbox condivisa +│/);
  assert.match(out, /├─► │ watchWorkspaceInbox +│/);
  assert.match(out, /│ ◇ peerMessageFromText +│/);
  assert.match(out, /└─no─► │ renderUserMessage +│/);
  assert.match(out, /│\n│ +▼\n/);
  assert.doesNotMatch(out, /…/);
  for (const row of out.split("\n")) assert.ok(terminalWidth(row) <= 60, row);
});

test("markdown: un blocco mermaid ancora aperto mostra un segnaposto stabile, non un disegno parziale", () => {
  const out = plain(renderMarkdown("Ecco:\n```mermaid\nflowchart TD\n  A[Uno] --> B[Due]\n  B --> C", { width: 60, theme }));
  assert.match(out, /Disegno del diagramma in corso/);
  assert.doesNotMatch(out, /Uno|Due/);
});

test("markdown: mermaid con label sull'arco", () => {
  const out = plain(renderMarkdown("```mermaid\nflowchart LR\nA-->|sì|B\n```", { width: 60, theme }));
  assert.match(out, /sì/);
  assert.match(out, /│ A │─+►│ B │/);
});

test("markdown: mermaid troppo largo ripiega sulla vista a elenco", () => {
  const nodes = Array.from({ length: 12 }, (_, i) => `A-->N${i}[Nodo numero ${i}]`).join("\n");
  const out = plain(renderMarkdown("```mermaid\ngraph TD\n" + nodes + "\n```", { width: 40, theme }));
  assert.match(out, /│ A │/);
  assert.match(out, /├─► │ Nodo numero 0 │/);
  assert.match(out, /└─► │ Nodo numero 11 │/);
});

test("markdown: mermaid pie come barre percentuali", () => {
  const out = plain(renderMarkdown('```mermaid\npie\n"A" : 75\n"B" : 25\n```', { width: 60, theme }));
  assert.match(out, /75%/);
  assert.match(out, /25%/);
});


test("standalone fenced filesystem paths render as compact rows without code frames", () => {
  for (const path of ["/home/danilov/progetti/gobidgroup/gobidgroup-talos", "C:\\Users\\name\\project", "../project/src", "~/project with spaces"]) {
    const rows = renderMarkdown("```\n" + path + "\n```", { width: 24, theme });
    const text = plainText(rows.join("\n"));
    assert.doesNotMatch(text, /╭|╰|code/);
    assert.ok(rows.every(row => terminalWidth(row) <= 24));
    assert.equal(rows.map(row => plainText(row)).join(""), path);
  }
  const command = renderMarkdown("```sh\n/usr/bin/tool --help\ngit status\n```", { width: 50, theme }).map(row => plainText(row).trimEnd());
  assert.deepEqual(command, ["sh", "/usr/bin/tool --help", "git status"]);
});

test("document links have visible button borders, retain clickable targets and fit narrow terminals", () => {
  for (const width of [12, 24, 80]) {
    const rows = renderMarkdown("[Apri il piano Project Tracking](/tmp/project-tracking.pdf)", { width, theme });
    const text = plainText(rows.join("\n"));
    assert.match(text, /^╭─/); assert.match(text, /╰─/);
    assert.ok(rows.every(row => terminalWidth(row) <= width));
    assert.match(rows.join("\n"), /\x1b\]8;;file:\/\/\/tmp\/project-tracking.pdf/);
  }
  const inline = renderMarkdown("Apri la [versione Markdown](/tmp/report.md) modificabile.", { width: 80, theme });
  assert.match(plainText(inline.join("\n")), /\[ versione Markdown \]/);
});

test("markdown: le citazioni applicano il grassetto senza mostrare i delimitatori e conservano il margine",()=>{
 for(const width of [12,24,60,100]){
  const rows=renderMarkdown("> **60,8%** — Gobid vende il 60,8% dei beni «Trasporti»: 5888 su 9678 catene d’asta.",{width,theme});
  const text=plainText(rows.join('\n'));
  assert.doesNotMatch(text,/\*\*/);assert.match(text,/60,8%/);assert.match(rows.join('\n'),/\x1b\[1m/);
  assert.ok(rows.every(row=>plainText(row).startsWith('│ ')));assert.ok(rows.every(row=>terminalWidth(row)<=width));
 }
});
test("markdown: grassetto, corsivo e link nelle citazioni sopravvivono al ritorno a capo",()=>{
 const rows=renderMarkdown("> **Una frase molto importante che continua per diverse righe** e *corsivo*, con [report](https://example.com/report).\n\nParagrafo normale.",{width:22,theme});
 const text=plainText(rows.join('\n'));assert.doesNotMatch(text,/\*|https:\/\//);
 assert.ok(rows.filter(row=>row.includes('\x1b[1m')).length>=2);
 assert.match(rows.join('\n'),/\x1b\[3m/);assert.match(rows.join('\n'),/\x1b\]8;;https:\/\/example.com\/report/);
 assert.ok(rows.every(row=>terminalWidth(row)<=22));
 assert.doesNotMatch(rows.at(-1)!,/\x1b\[1m|│/);
});
test("markdown: il codice inline nelle citazioni conserva gli asterischi letterali",()=>{
 const rows=renderMarkdown('> `**letterale**`',{width:30,theme});
 assert.match(plainText(rows.join('\n')),/\*\*letterale\*\*/);assert.doesNotMatch(rows.join('\n'),/\x1b\[1m/);
});

test("markdown: termini tra caporali e percentuali hanno accenti distinti anche dentro il grassetto",()=>{
 const terms:string[]=[],percentages:string[]=[];
 const highlighted={...theme,markdownTerm:(s:string)=>{terms.push(plainText(s));return theme.accent(s);},markdownPercent:(s:string)=>{percentages.push(plainText(s));return theme.yellow(s);}};
 const rows=renderMarkdown('Come scelgo: «Arte > **Quadri**» da «Arte e collezionismo». Venduti **60,8%**, media 47.1%, variazione −2,5 %.',{width:120,theme:highlighted});
 const text=plainText(rows.join('\n'));
 assert.match(terms.join(''),/«Arte > Quadri»/);assert.match(terms.join(''),/«Arte e collezionismo»/);
 assert.equal(percentages.join(''),'60,8%47.1%−2,5 %');assert.doesNotMatch(text,/\*\*/);
 assert.match(rows.join('\n'),/\x1b\[1m/);assert.doesNotMatch(terms.join(''),/Come scelgo|Venduti/);
});
test("markdown: gli accenti seguono i ritorni a capo nelle citazioni e non modificano codice o link",()=>{
 for(const width of [14,24,60]){
  const terms:string[]=[],percentages:string[]=[];
  const highlighted={...theme,markdownTerm:(s:string)=>{terms.push(plainText(s));return theme.accent(s);},markdownPercent:(s:string)=>{percentages.push(plainText(s));return theme.yellow(s);}};
  const rows=renderMarkdown('> «Categoria molto lunga con **60,8%** di beni»; `«codice 99%»` e [report 25%](https://example.com/report).',{width,theme:highlighted});
  assert.ok(rows.every(row=>terminalWidth(row)<=width));assert.ok(terms.length>1);assert.equal(percentages.join(''),'60,8%');
  assert.doesNotMatch(terms.join(''),/codice|report/);assert.match(rows.join('\n'),/\x1b\]8;;https:\/\/example.com\/report/);
 }
});
test("markdown: la colorazione delle percentuali conserva formati locali e non prende numeri dentro identificatori",()=>{
 const percentages:string[]=[];
 const highlighted={...theme,markdownPercent:(s:string)=>{percentages.push(plainText(s));return theme.yellow(s);}};
 renderMarkdown('0% 100% +12,5% 1.234,5% 1,234.5% 60\u00a0% id50% 10%foo «senza chiusura',{width:120,theme:highlighted});
 assert.equal(percentages.join(''),'0%100%+12,5%1.234,5%1,234.5%60\u00a0%');
});

test("shell fences distinguish commands, variables, strings, options and comments and retain colors after wrapping",()=>{
 const source=['ssh sister-ec2','cd /opt/sister','# copia di sicurezza','sudo cp -a backend/.env ".releases/$TS/before/backend.env"','read -rsp \'Nuova password: \' NEWPASS; echo','echo "$NEWPASS" | grep -c ok','printf %s $NEWPASS'];
 for(const language of ["bash","sh","shell","zsh","powershell"])for(const width of [24,50,100]) {
  const rows=renderMarkdown('```'+language+'\n'+source.join('\n')+'\n```',{width,theme});
  for(const row of rows)assert.ok(terminalWidth(row)<=width);
  const text=plainText(rows.join('\n'));
  assert.match(text,/ssh sister-ec2/);assert.match(text,/cd \/opt\/sister/);
  assert.ok(rows.some(row=>row.includes((theme.command??theme.danTag)("ssh sister-ec2")))||rows.some(row=>row.includes((theme.command??theme.danTag)("ssh "))));
  assert.ok(rows.some(row=>row.includes(theme.dim("# copia di sicurezza"))));
  assert.ok(rows.some(row=>row.includes(theme.danArrow("-a"))));
  assert.ok(rows.some(row=>row.includes(theme.danId("$NEWPASS"))));
  const stringColor=theme.danValue("marker").match(/\x1b\[[0-9;]*m/)?.[0];
  assert.ok(stringColor&&rows.some(row=>row.includes(stringColor)));
 }
});

test("single-line cd commands are colored and shell source cannot inject terminal controls",()=>{
 const row=renderMarkdown('```bash\ncd /opt/sister\n```',{width:80,theme}).join('\n');
 assert.ok(row.includes((theme.command??theme.danTag)("cd")));assert.doesNotMatch(plainText(row),/╭/);
 const injected=renderMarkdown('```bash\necho \x1b]8;;https://evil.test\x1b\\bad\x1b]8;;\x1b\\\n```',{width:80,theme}).join('\n');
 assert.ok(!injected.includes("https://evil.test"));
});

test("code blocks get their own background across the full width and colored syntax, and copy back as the original code", () => {
  const rows = renderMarkdown('```json\n{\n  "tabs": true,\n  "n": 12\n}\n```', { width: 40, theme });
  assert.deepEqual(rows.map(row => plainText(row).trimEnd()), ["json", "{", '  "tabs": true,', '  "n": 12', "}"]);
  for (const row of rows) {
    assert.equal(terminalWidth(row), 40);
    assert.match(row, /\x1b\[48;2;/);
  }
  const joined = rows.join("\n");
  const colors = new Set([...joined.matchAll(/\x1b\[38;2;(\d+;\d+;\d+)m/g)].map(match => match[1]));
  assert.ok(colors.size >= 4, "keys, literals, numbers and punctuation have distinct colors");
  const code = renderMarkdown("```ts\nconst x = await load(\"a\"); // nota\n```", { width: 60, theme });
  assert.equal(plainText(code[1]!).trimEnd(), 'const x = await load("a"); // nota');
  assert.match(code[1]!, /\x1b\[1m/);
  const plain = { ...theme, codeBlock: undefined, codeToken: undefined };
  assert.deepEqual(renderMarkdown("```\nabc\n```", { width: 20, theme: plain }).map(row => plainText(row)), ["abc"]);
});

test("the highlighter keeps every character and only treats comment markers as comments in languages that use them", () => {
  const kinds: string[] = [];
  const paint = (kind: string, text: string) => { kinds.push(`${kind}:${text}`); return text; };
  for (const [line, lang] of [['{"a#b": "--x"} // c', "json"], ["x = 1  # commento", "python"], ["SELECT 1 -- c", "sql"], ["#include <a.h>", "c"]] as const) {
    assert.equal(highlightCode(line, lang, paint), line);
  }
  kinds.length = 0; highlightCode("x = 1  # commento", "python", paint);
  assert.ok(kinds.includes("comment:# commento"));
  kinds.length = 0; highlightCode("SELECT 1 -- c", "sql", paint);
  assert.ok(kinds.includes("comment:-- c"));
  kinds.length = 0; highlightCode('{"a": "#b"}', "json", paint);
  assert.deepEqual(kinds.filter(kind => !kind.startsWith("text:")), ["punctuation:{", 'property:"a"', "operator::", 'string:"#b"', "punctuation:}"]);
});
