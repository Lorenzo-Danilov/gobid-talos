import { makeTheme, renderAssistantSegment } from "../src/tui/branding.js";
import { GOBIDGROUP_DARK, GOBIDGROUP_LIGHT } from "../src/tui/theme.js";
import { plainText, terminalWidth } from "../src/tui/terminal-text.js";

const text = [
  "**Colore del pulsante aggiornato.** Il controllo è ora più leggibile.", "",
  "| Modifica | Esito |", "| --- | ---: |",
  "| Colore principale | Blu |", "| Contrasto del testo | Verificato |", "",
  "1. Individuato il componente.", "2. Aggiornata la proprietà `background-color`.",
  "3. Verificato il risultato.", "", "Puoi consultare il [file modificato](src/button.css).", "",
  "```css", ".button { background-color: #2563eb; }", "```",
].join("\n");

for (const spec of [GOBIDGROUP_DARK, GOBIDGROUP_LIGHT]) {
  for (const width of [32, 48, 80, 120]) {
    const rendered = renderAssistantSegment(text, makeTheme({}, spec), width);
    for (const line of rendered.split("\n")) {
      if (terminalWidth(line) >= width) throw new Error(`Overflow at ${width}: ${plainText(line)}`);
    }
    if (width === 80 && spec === GOBIDGROUP_DARK) console.log(rendered);
  }
}
