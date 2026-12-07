export const MAX_LATO_PX = 8000;

export const LATO_CONSIGLIATO_PX = 1568;

export const MAX_BYTES = 5 * 1024 * 1024;

export interface Dimensioni {
  readonly larghezza: number;
  readonly altezza: number;
  readonly formato: "png" | "jpeg" | "gif" | "webp";
}

function leggiPng(b: Uint8Array): Dimensioni | null {
  if (b.length < 24) return null;
  const firma = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!firma.every((v, i) => b[i] === v)) return null;
  if (String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!) !== "IHDR") return null;
  const leggi32 = (o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
  return { larghezza: leggi32(16), altezza: leggi32(20), formato: "png" };
}

function leggiGif(b: Uint8Array): Dimensioni | null {
  if (b.length < 10) return null;
  const testa = String.fromCharCode(...b.slice(0, 6));
  if (testa !== "GIF87a" && testa !== "GIF89a") return null;
  return { larghezza: b[6]! | (b[7]! << 8), altezza: b[8]! | (b[9]! << 8), formato: "gif" };
}

function leggiJpeg(b: Uint8Array): Dimensioni | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i += 1; continue; }
    const marcatore = b[i + 1]!;
    if (marcatore === 0xff) { i += 1; continue; }
    if (marcatore >= 0xc0 && marcatore <= 0xcf && marcatore !== 0xc4 && marcatore !== 0xc8 && marcatore !== 0xcc) {
      return { altezza: (b[i + 5]! << 8) | b[i + 6]!, larghezza: (b[i + 7]! << 8) | b[i + 8]!, formato: "jpeg" };
    }
    const lunghezza = (b[i + 2]! << 8) | b[i + 3]!;
    if (lunghezza < 2) return null;
    i += 2 + lunghezza;
  }
  return null;
}

function leggiWebp(b: Uint8Array): Dimensioni | null {
  if (b.length < 30) return null;
  if (String.fromCharCode(...b.slice(0, 4)) !== "RIFF") return null;
  if (String.fromCharCode(...b.slice(8, 12)) !== "WEBP") return null;
  const chunk = String.fromCharCode(...b.slice(12, 16));
  if (chunk === "VP8 ") {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return {
      larghezza: ((b[27]! << 8) | b[26]!) & 0x3fff,
      altezza: ((b[29]! << 8) | b[28]!) & 0x3fff,
      formato: "webp",
    };
  }
  if (chunk === "VP8L") {
    const bits = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24);
    return { larghezza: (bits & 0x3fff) + 1, altezza: ((bits >> 14) & 0x3fff) + 1, formato: "webp" };
  }
  if (chunk === "VP8X") {
    const dim = (o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16)) + 1;
    return { larghezza: dim(24), altezza: dim(27), formato: "webp" };
  }
  return null;
}

export function dimensioni(bytes: Uint8Array | null | undefined): Dimensioni | null {
  if (!bytes || bytes.length < 10) return null;
  try {
    return leggiPng(bytes) ?? leggiJpeg(bytes) ?? leggiGif(bytes) ?? leggiWebp(bytes);
  } catch {
    return null;
  }
}

export function dimensioniDaBase64(data: string | null | undefined): Dimensioni | null {
  const testo = String(data ?? "").replace(/\s+/g, "");
  if (!testo) return null;
  try {
    return dimensioni(Buffer.from(testo.slice(0, 87400), "base64"));
  } catch {
    return null;
  }
}

export function fattoreDiRiduzione(d: Dimensioni, latoMax = LATO_CONSIGLIATO_PX): number {
  const lungo = Math.max(d.larghezza, d.altezza);
  if (lungo <= latoMax || lungo <= 0) return 1;
  return latoMax / lungo;
}

export function ridimensionaA(d: Dimensioni, latoMax = LATO_CONSIGLIATO_PX): { larghezza: number; altezza: number } {
  const f = fattoreDiRiduzione(d, latoMax);
  return {
    larghezza: Math.max(1, Math.round(d.larghezza * f)),
    altezza: Math.max(1, Math.round(d.altezza * f)),
  };
}

export interface Verdetto {
  readonly ok: boolean;
  readonly spiegazione?: string;
  readonly dimensioni?: Dimensioni;
}

export function verifica(
  bytesBase64: string,
  opts: { readonly nome?: string; readonly latoMax?: number } = {},
): Verdetto {
  const latoMax = opts.latoMax ?? MAX_LATO_PX;
  const d = dimensioniDaBase64(bytesBase64);
  if (!d) return { ok: true };

  const lungo = Math.max(d.larghezza, d.altezza);
  if (lungo > latoMax) {
    const nome = opts.nome ? `"${opts.nome}"` : "L'immagine";
    return {
      ok: false,
      dimensioni: d,
      spiegazione:
        `${nome} e' ${d.larghezza}×${d.altezza} pixel e non puo' essere letta dal modello: `
        + `il limite e' ${latoMax} pixel per lato. `
        + `Ridimensionala (il lato lungo entro ${LATO_CONSIGLIATO_PX} px va benissimo) e riprova.`,
    };
  }
  return { ok: true, dimensioni: d };
}

export function spiegaErroreImmagine(dettaglio: string): string | null {
  return riconosci(dettaglio);
}

export function messaggioErroreTurno(etichettaProvider: string, status: number, dettaglio: string): string {
  const spiegazione = riconosci(dettaglio);
  if (spiegazione) return spiegazione;
  return `Errore ${etichettaProvider} (${status}): ${dettaglio}`;
}

function riconosci(dettaglio: string): string | null {
  const testo = String(dettaglio ?? "");
  if (/image dimensions exceed max allowed size/i.test(testo)) {
    const px = /(\d{3,5})\s*pixels/i.exec(testo)?.[1] ?? String(MAX_LATO_PX);
    return `Un'immagine allegata supera i ${px} pixel per lato, il massimo che il modello accetta. `
      + `Ridimensionala (lato lungo entro ${LATO_CONSIGLIATO_PX} px) e rimandala.`;
  }
  if (/image exceeds \d+\s*MB|image.*too large/i.test(testo)) {
    return "Un'immagine allegata e' troppo pesante per il modello. Riducila di dimensione e rimandala.";
  }
  if (/could not process image|unsupported image|invalid image/i.test(testo)) {
    return "Un'immagine allegata non e' in un formato leggibile dal modello (servono PNG, JPEG, WebP o GIF).";
  }
  return null;
}
