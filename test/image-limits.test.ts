import { describe, expect, test } from "bun:test";
import { toAnthropicMessages } from "../src/providers/anthropic.js";
import {
  LATO_CONSIGLIATO_PX,
  MAX_LATO_PX,
  dimensioni,
  dimensioniDaBase64,
  fattoreDiRiduzione,
  ridimensionaA,
  spiegaErroreImmagine,
  verifica,
} from "../src/core/image-limits.js";

function pngHeader(w: number, h: number): Uint8Array {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  b.set([0, 0, 0, 13], 8);
  b.set([0x49, 0x48, 0x44, 0x52], 12);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
}

function jpegHeader(w: number, h: number, conExif = false): Uint8Array {
  const parti: number[] = [0xff, 0xd8];
  if (conExif) {
    const corpo = new Array(300).fill(0x20);
    parti.push(0xff, 0xe1, ((corpo.length + 2) >> 8) & 0xff, (corpo.length + 2) & 0xff, ...corpo);
  }
  parti.push(0xff, 0xc0, 0x00, 0x11, 0x08, (h >> 8) & 0xff, h & 0xff, (w >> 8) & 0xff, w & 0xff);
  parti.push(...new Array(8).fill(0));
  return new Uint8Array(parti);
}

function gifHeader(w: number, h: number): Uint8Array {
  const b = new Uint8Array(13);
  b.set([...Buffer.from("GIF89a", "ascii")], 0);
  b[6] = w & 0xff; b[7] = (w >> 8) & 0xff;
  b[8] = h & 0xff; b[9] = (h >> 8) & 0xff;
  return b;
}

function webpVp8xHeader(w: number, h: number): Uint8Array {
  const b = new Uint8Array(32);
  b.set([...Buffer.from("RIFF", "ascii")], 0);
  b.set([...Buffer.from("WEBP", "ascii")], 8);
  b.set([...Buffer.from("VP8X", "ascii")], 12);
  const scrivi24 = (o: number, v: number) => {
    b[o] = (v - 1) & 0xff; b[o + 1] = ((v - 1) >> 8) & 0xff; b[o + 2] = ((v - 1) >> 16) & 0xff;
  };
  scrivi24(24, w);
  scrivi24(27, h);
  return b;
}

describe("lettura delle dimensioni", () => {
  test("PNG", () => {
    expect(dimensioni(pngHeader(1920, 1080))).toEqual({ larghezza: 1920, altezza: 1080, formato: "png" });
  });

  test("PNG oltre i 16 bit per lato", () => {
    expect(dimensioni(pngHeader(12000, 9000))?.larghezza).toBe(12000);
  });

  test("JPEG, anche con un EXIF davanti", () => {
    expect(dimensioni(jpegHeader(800, 600))).toEqual({ larghezza: 800, altezza: 600, formato: "jpeg" });
    expect(dimensioni(jpegHeader(4032, 3024, true))).toEqual({ larghezza: 4032, altezza: 3024, formato: "jpeg" });
  });

  test("GIF e WebP", () => {
    expect(dimensioni(gifHeader(320, 240))).toEqual({ larghezza: 320, altezza: 240, formato: "gif" });
    expect(dimensioni(webpVp8xHeader(2560, 1440))).toEqual({ larghezza: 2560, altezza: 1440, formato: "webp" });
  });

  test("cio che non e un'immagine non lancia: ritorna null", () => {
    expect(dimensioni(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(dimensioni(new Uint8Array(0))).toBeNull();
    expect(dimensioni(null)).toBeNull();
    expect(dimensioni(new Uint8Array(200))).toBeNull();
    expect(dimensioni(pngHeader(100, 100).slice(0, 14))).toBeNull();
  });

  test("un JPEG senza frame non manda il parser in ciclo", () => {
    const b = new Uint8Array([0xff, 0xd8, ...new Array(500).fill(0xff)]);
    expect(dimensioni(b)).toBeNull();
  });

  test("dalla base64 si legge solo la testa", () => {
    const grande = new Uint8Array(3_000_000);
    grande.set(pngHeader(4000, 3000), 0);
    const b64 = Buffer.from(grande).toString("base64");
    expect(dimensioniDaBase64(b64)).toEqual({ larghezza: 4000, altezza: 3000, formato: "png" });
    expect(dimensioniDaBase64("")).toBeNull();
    expect(dimensioniDaBase64("non-base64-@@@")).toBeNull();
  });
});

describe("riduzione", () => {
  test("cio che ci sta gia dentro non si tocca", () => {
    const d = { larghezza: 1200, altezza: 800, formato: "png" } as const;
    expect(fattoreDiRiduzione(d)).toBe(1);
    expect(ridimensionaA(d)).toEqual({ larghezza: 1200, altezza: 800 });
  });

  test("il lato lungo finisce esattamente sul limite e le proporzioni tengono", () => {
    const d = { larghezza: 12000, altezza: 9000, formato: "png" } as const;
    const r = ridimensionaA(d);
    expect(Math.max(r.larghezza, r.altezza)).toBe(LATO_CONSIGLIATO_PX);
    expect(r.larghezza / r.altezza).toBeCloseTo(12000 / 9000, 2);
  });

  test("un'immagine altissima e strettissima non collassa a zero", () => {
    const r = ridimensionaA({ larghezza: 3, altezza: 20000, formato: "png" });
    expect(r.altezza).toBe(LATO_CONSIGLIATO_PX);
    expect(r.larghezza).toBeGreaterThanOrEqual(1);
  });
});

describe("verdetto sull'invio", () => {
  test("oltre il limite duro si rifiuta con una spiegazione leggibile", () => {
    const b64 = Buffer.from(pngHeader(12000, 9000)).toString("base64");
    const v = verifica(b64, { nome: "schermata.png" });
    expect(v.ok).toBe(false);
    expect(v.spiegazione).toContain("12000×9000");
    expect(v.spiegazione).toContain("schermata.png");
    expect(v.spiegazione).toContain(String(MAX_LATO_PX));
    expect(v.spiegazione).not.toContain("content");
    expect(v.spiegazione).not.toContain("base64");
  });

  test("sotto il limite passa", () => {
    const b64 = Buffer.from(pngHeader(1920, 1080)).toString("base64");
    expect(verifica(b64).ok).toBe(true);
  });

  test("esattamente sul limite passa: il confine e incluso", () => {
    const b64 = Buffer.from(pngHeader(MAX_LATO_PX, 100)).toString("base64");
    expect(verifica(b64).ok).toBe(true);
  });

  test("un formato non riconosciuto passa: in dubbio decide il server", () => {
    expect(verifica("QUJD").ok).toBe(true);
    expect(verifica("").ok).toBe(true);
  });
});

describe("traduzione dell'errore dell'API", () => {
  test("il 400 sulle dimensioni diventa una frase", () => {
    const grezzo = '{"type":"error","error":{"type":"invalid_request_error","message":'
      + '"messages.0.content.1.image.source.base64.data: At least one of the image dimensions '
      + 'exceed max allowed size: 8000 pixels"}}';
    const s = spiegaErroreImmagine(grezzo);
    expect(s).toContain("8000 pixel per lato");
    expect(s).toContain("Ridimensionala");
    expect(s).not.toContain("messages.0");
  });

  test("un errore che non riguarda le immagini non viene tradotto", () => {
    expect(spiegaErroreImmagine("rate limit exceeded")).toBeNull();
    expect(spiegaErroreImmagine("")).toBeNull();
  });
});

describe("integrazione con il payload Anthropic", () => {
  function richiesta(dataBase64: string) {
    return {
      system: "",
      model: "claude-opus-4",
      tools: [],
      messages: [
        {
          role: "user" as const,
          content: [
            { type: "text" as const, text: "guarda questa" },
            {
              type: "image" as const,
              data: dataBase64,
              mime: "image/png",
              source: String.raw`C:\Users\example\AppData\Local\Temp\schermata.png`,
            },
          ],
        },
      ],
    } as never;
  }

  test("un'immagine enorme diventa testo e il turno parte lo stesso", () => {
    const b64 = Buffer.from(pngHeader(12000, 9000)).toString("base64");
    const msgs = toAnthropicMessages(richiesta(b64)) as Array<{ content: Array<Record<string, unknown>> }>;
    const blocchi = msgs[0]!.content;
    expect(blocchi[0]).toEqual({ type: "text", text: "guarda questa" });
    expect(blocchi[1]!["type"]).toBe("text");
    expect(String(blocchi[1]!["text"])).toContain("12000×9000");
    expect(String(blocchi[1]!["text"])).toContain("schermata.png");
    expect(String(blocchi[1]!["text"])).not.toContain("AppData");
  });

  test("un'immagine normale resta un blocco immagine", () => {
    const b64 = Buffer.from(pngHeader(1600, 900)).toString("base64");
    const msgs = toAnthropicMessages(richiesta(b64)) as Array<{ content: Array<Record<string, unknown>> }>;
    expect(msgs[0]!.content[1]!["type"]).toBe("image");
  });
});
