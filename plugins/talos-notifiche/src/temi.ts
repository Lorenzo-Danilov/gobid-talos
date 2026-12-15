import { configTalos } from "./impostazioni.ts";

export const TEMI: Readonly<Record<string, string>> = {
  "gobidgroup-dark": "scena=keep;inchiostro=#131412;banda=#131412;titolo=#d8ff2f;testo=#e9ece2;tenue=#969e8c;bordo=#131412",
  "gobidgroup-lime": "scena=keep;inchiostro=#131412;banda=#171d18;titolo=#d8ff2f;testo=#e8ebef;tenue=#a5afbb;bordo=#2c3828",
  "gobidgroup-light": "scena=keep;inchiostro=#131412;banda=#f5f4ee;titolo=#4d641b;testo=#1c2024;tenue=#505b65;bordo=#9aa1a8",
  "gobidgroup-white": "scena=keep;inchiostro=#131412;banda=#ffffff;titolo=#4d641b;testo=#111417;tenue=#505b65;bordo=#c4c9cf",
  "gobidgroup-acqua": "scena=#79d4d2;inchiostro=#111f24;banda=#111f24;titolo=#79d4d2;testo=#e8ebef;tenue=#a5afbb;bordo=#233e47",
  "gobidgroup-dark-blue": "scena=#a6c6ff;inchiostro=#111a2a;banda=#111a2a;titolo=#a6c6ff;testo=#e8ebef;tenue=#a5afbb;bordo=#243a55",
  "gobidgroup-amethyst": "scena=#c7b0ed;inchiostro=#1c1928;banda=#1c1928;titolo=#c7b0ed;testo=#e8ebef;tenue=#a5afbb;bordo=#382f49",
  "gobidgroup-copper": "scena=#dfb28e;inchiostro=#211b19;banda=#211b19;titolo=#dfb28e;testo=#e8ebef;tenue=#a5afbb;bordo=#413128",
  "gobidgroup-rose": "scena=#e0b1c7;inchiostro=#221b22;banda=#221b22;titolo=#e0b1c7;testo=#e8ebef;tenue=#a5afbb;bordo=#423142",
};

export const TEMA_RISERVA = "gobidgroup-dark";
export const TEMA_CHIARO = "gobidgroup-white";

export function temaAttivo(): string {
  const c = configTalos();
  const ui = c.ui && typeof c.ui === "object" ? (c.ui as Record<string, unknown>) : {};
  const t = typeof ui.theme === "string" && ui.theme ? ui.theme : typeof c.theme === "string" && c.theme ? c.theme : "auto";
  return t;
}

export interface ColoriRiquadro {
  tema: string;
  temaChiaro: string;
  temaScuro: string;
}

export function coloriRiquadro(nome: string = temaAttivo()): ColoriRiquadro {
  const chiaro = TEMI[TEMA_CHIARO];
  const scuro = TEMI[TEMA_RISERVA];
  if (nome === "auto") return { tema: "auto", temaChiaro: chiaro, temaScuro: scuro };
  return { tema: TEMI[nome] ?? scuro, temaChiaro: chiaro, temaScuro: scuro };
}
