import { normalizeToken } from "./lexical-search.js";

const FUNCTION_WORDS: ReadonlySet<string> = new Set(`
about after again all also always any because been before being both but can cannot change could did does doing done down
each either else even every exact exactly few first had has have having her here him his how its just keep last less let like
make many may might more most much must need never new next not now off once one only other our out over own please same say
she should some such sure than their them then there these they thing think those through too two under until upon use used
using very want was way well were what when where whether which while who why will without work would yes yet your
abbiamo adesso allora altra altre altri altro ancora appena avere bene certo ciascuno ciao cosa cose cosi cui dalla dalle
dallo dopo dove dovrebbe ecco era erano esatto essere fanno fatto forse grazie hai hanno invece loro mai mentre meno mia mie
miei mio molta molte molti molto nella nelle nello nessuna nessuno noi nostro nulla nuova nuove nuovi nuovo oppure ora ossia
perche pero poco possiamo posso potrebbe prima prime primo prossimo pure puoi pur qualche qualcosa quale quali quando quanto
quella quelle quelli quello queste questi qui sara sempre senza sia siamo sono sopra sotto stata stato stesse stessi stesso
sua sue sulla sulle sullo suo suoi tanto tua tue tuoi tuo tutta tutte tutti tutto verso voglio vorrei
`.trim().split(/\s+/).map(normalizeToken));

export function focusTerms(terms: readonly string[]): readonly string[] {
  return terms.filter((term) => !FUNCTION_WORDS.has(term));
}
