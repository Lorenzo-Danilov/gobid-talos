import { test } from "node:test";
import assert from "node:assert/strict";
import { buildConfig } from "../src/core/config.js";
import { makeTheme } from "../src/tui/branding.js";
import { renderMarkdown } from "../src/tui/markdown.js";
import { displayMath, inlineMath } from "../src/tui/math-unicode.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const theme = makeTheme(buildConfig({ cwd: process.cwd(), env: { TALOS_NO_GLOBAL_CONFIG: "1" } }).ui);
const shown = (text: string, width = 80): string => renderMarkdown(text, { width, theme }).map(plainText).join("\n");
const tex = String.raw;

test("formule nel testo in caratteri leggibili", () => {
  const cases: readonly (readonly [string, string])[] = [
    [tex`E = mc^2`, "E = mc²"], [tex`\frac{a+b}{2c}`, "(a + b)/(2c)"], [tex`\frac{1}{2}x`, "½x"], [tex`\sqrt{x^2+1}`, "√(x² + 1)"], [tex`\sqrt[3]{x}`, "∛x"],
    [tex`\alpha \le \beta`, "α ≤ β"], [tex`\sum_{i=1}^{n} i^2`, "∑ᵢ₌₁ⁿ i²"], [tex`x_{i,j}`, "x_(i,j)"], [tex`f'(x) = -2x`, "f′(x) = −2x"],
    [tex`\left(\frac{a}{b}\right)^2`, "(a/b)²"], [tex`\begin{pmatrix}1 & 2\\ 3 & 4\end{pmatrix}`, "(1 2; 3 4)"], [tex`10{,}5`, "10,5"],
    [tex`\frac{\partial f}{\partial x}`, "∂f/∂x"], [tex`x \in \mathbb{R}^n`, "x ∈ ℝⁿ"], [tex`90^\circ`, "90°"],
  ];
  for (const [source, expected] of cases) assert.equal(inlineMath(source), expected, source);
  for (const source of [tex`\ignoto{x}`, tex`\frac{a}`, tex`{x`, tex`x^`, tex`\begin{matrix}1`, "{".repeat(200)]) assert.equal(inlineMath(source), undefined, source);
});

test("formule su righe proprie con frazioni e matrici", () => {
  assert.deepEqual(displayMath(tex`x = \frac{a+b}{2}`, 40), ["     a + b", "x = ───────", "       2"]);
  assert.deepEqual(displayMath(tex`\begin{bmatrix}1 & 20\\ 3 & 4\end{bmatrix}`, 40), ["⎡ 1  20 ⎤", "⎣ 3  4  ⎦"]);
  assert.deepEqual(displayMath(tex`\begin{aligned}a &= b+c\\ &= d\end{aligned}`, 40), ["a = b + c", "  = d"]);
  assert.equal(displayMath(tex`x = \frac{a+b}{2}`, 5), undefined);
  const block = shown(tex`Prima
$$
x = \frac{a}{b}
$$
Dopo`);
  assert.match(block, /Prima\n +a\n +x = ───\n +b\nDopo/);
  assert.match(shown(tex`\[ x^2 \]`), /^ *x²$/);
});

test("formule dentro il testo, con il sorgente se non si possono mostrare", () => {
  assert.equal(shown(tex`Dato $x_i$ e \(a^2\), **vale $a*b*c = 1$**.`), "Dato xᵢ e a², vale a * b * c = 1.");
  assert.equal(shown(tex`Con $\ignoto{a_b}_c$ resta`), tex`Con $\ignoto{a_b}_c$ resta`);
  assert.equal(shown(tex`$$\ignoto{x}$$`), tex`$$\ignoto{x}$$`);
  assert.match(shown("| Formula |\n| --- |\n| $x^2$ |"), /x²/);
  for (const row of renderMarkdown(tex`Una riga lunga con $x_1 + x_2 + x_3 = \sqrt{y}$ che va a capo`, { width: 20, theme })) assert.ok(terminalWidth(row) <= 20);
});

test("importi, variabili, percorsi e codice restano uguali", () => {
  for (const text of ["costa $5 e $10", "da $5-$10", "$HOME/bin:$PATH", "echo $a $b", "$HOME e $USER$", "kill $$ and echo $$", "US$5=US$6", "$my_var$", "$5 = $6",
    "$a=1;$b=2", "$100 + $200 = $300", "tra $20k-30k$", "$5 + iva = 6$", "prezzo $5/mese, $6/mese", "awk {print $1+$2}"]) assert.equal(shown(text), text);
  assert.equal(shown("`$x^2$` e `\\(a\\)`"), "$x^2$ e \\(a\\)");
  assert.match(shown("```text\n$$x^2$$\n```"), /\$\$x\^2\$\$/);
  assert.equal(shown("\\[non link\\]"), "[non link]");
  assert.equal(shown("$$x^2\n\ntesto"), "$$x^2\n\ntesto");
});
