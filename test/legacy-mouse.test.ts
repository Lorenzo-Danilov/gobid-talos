import { describe, expect, test } from "bun:test";
import { isPartialLegacyMouse, parseLegacyMouse } from "../src/tui/legacy-mouse.js";

const x10 = (code: number, x: number, y: number) => `\x1b[M${String.fromCharCode(code + 32, x + 32, y + 32)}`;

describe("legacy mouse", () => {
  test("decodifica il movimento X10 che finiva nel prompt come testo", () => {
    expect(parseLegacyMouse("\x1b[MCHH")).toEqual({ length: 6, button: 35, x: 40, y: 40, press: true });
    expect(parseLegacyMouse(x10(35, 27, 39) + "resto")).toEqual({ length: 6, button: 35, x: 27, y: 39, press: true });
  });

  test("distingue pressione, rilascio e rotella", () => {
    expect(parseLegacyMouse(x10(0, 5, 6))).toMatchObject({ button: 0, press: true });
    expect(parseLegacyMouse(x10(3, 5, 6))).toMatchObject({ button: 3, press: false });
    expect(parseLegacyMouse(x10(64, 5, 6))).toMatchObject({ button: 64, press: true });
  });

  test("riconosce le sequenze incomplete e rifiuta le altre", () => {
    expect(isPartialLegacyMouse("\x1b[M")).toBe(true);
    expect(isPartialLegacyMouse("\x1b[MC")).toBe(true);
    expect(isPartialLegacyMouse("\x1b[MCHH")).toBe(false);
    expect(parseLegacyMouse("\x1b[MC")).toBeNull();
    expect(parseLegacyMouse("\x1b[<35;1;1M")).toBeNull();
    expect(parseLegacyMouse("\x1b[M\x1f!!")).toBeNull();
  });
});
