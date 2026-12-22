export interface PixelScene { readonly width: number; readonly height: number; readonly pixels: readonly string[] }
const W = 40, H = 24;
const palettes: Readonly<Record<string, readonly string[]>> = {
  dark: ["1e1e1e", "2e2e2e", "484848", "8c8c8c", "d3e65d", "cfcfcf"],
  light: ["e8dcca", "c8b9a2", "859b91", "476e69", "fff1c4", "b2c9bc"],
  white: ["ffffff", "e3e6ea", "aab3bd", "5c6873", "fff4cc", "d3e65d"],
  lime: ["172b2a", "29443a", "3f6350", "86a765", "d9eaa0", "b2c979"],
  acqua: ["122e3b", "1c4b59", "2a7180", "62b9b3", "f3dda7", "b4e4db"],
  "dark-blue": ["101c3b", "233459", "3c5280", "7197bd", "ecdab7", "b3d4e7"],
  amethyst: ["241c3c", "3e315b", "645080", "9e88b8", "e8d4bc", "c5addc"],
  copper: ["33262d", "654046", "9e5d49", "cc9164", "f4d09b", "e5b482"],
  rose: ["302135", "54364c", "81556b", "bc8496", "f5d5bd", "e9b7be"],
};
export function pixelScene(name: string): PixelScene {
  const kind = name.replace(/^gobidgroup-/, ""), palette = palettes[kind] ?? palettes["dark"]!;
  const pixels = Array<string>(W * H).fill(palette[0]!);
  const dot = (x: number, y: number, c: number) => { if (x >= 0 && x < W && y >= 0 && y < H) pixels[y * W + x] = palette[c]!; };
  const rect = (x: number, y: number, w: number, h: number, c: number) => {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) dot(xx, yy, c);
  };
  const disc = (x: number, y: number, r: number, c: number) => {
    for (let yy = -r; yy <= r; yy++) for (let xx = -r; xx <= r; xx++) if (xx * xx + yy * yy <= r * r) dot(x + xx, y + yy, c);
  };
  const ridge = (heights: readonly number[], c: number) => {
    for (let x = 0; x < W; x++) {
      const p = x * (heights.length - 1) / (W - 1), i = Math.floor(p);
      const y = Math.round(heights[i]! + ((heights[i + 1] ?? heights[i]!) - heights[i]!) * (p - i));
      rect(x, y, 1, H - y, c);
    }
  };
  const stars = () => { for (const [x, y] of [[3, 3], [12, 6], [21, 2], [35, 4], [6, 10], [31, 9]] as const) dot(x, y, 5); };
  const pine = (x: number, y: number, size: number, c: number) => {
    for (let r = 0; r < size; r++) rect(x - Math.floor(r / 2), y + r, 1 + 2 * Math.floor(r / 2), 1, c);
    rect(x, y + size, 1, 2, 3);
  };
  const water = (y: number) => {
    rect(0, y, W, H - y, 1);
    for (let row = y + 1; row < H; row += 2) for (let x = (row * 7) % 9; x < W; x += 11) rect(x, row, 3 + row % 3, 1, row % 3 ? 2 : 3);
  };
  switch (kind) {
    case "light":
    case "white":
      disc(29, 6, 4, 4); rect(4, 5, 8, 1, 5); rect(7, 4, 6, 1, 5);
      ridge([16, 8, 16, 10, 17], 1); ridge([20, 14, 18, 12, 21], 2);
      water(19); rect(26, 20, 7, 1, 4); rect(28, 22, 3, 1, 4);
      pine(4, 13, 7, 3); pine(8, 16, 5, 3); break;
    case "lime":
      stars(); disc(29, 5, 3, 4); disc(31, 4, 3, 0);
      ridge([15, 10, 16, 12, 17], 1); ridge([19, 16, 19, 14, 19], 2);
      pine(5, 8, 10, 2); pine(12, 10, 9, 3); pine(34, 9, 11, 2); pine(38, 14, 8, 3);
      rect(19, 16, 10, 6, 1);
      for (let r = 0; r < 5; r++) rect(18 + r, 16 - r, 12 - 2 * r, 1, 3);
      rect(21, 18, 2, 2, 4); rect(25, 19, 2, 3, 0); rect(27, 12, 1, 3, 2);
      ridge([23, 21, 23, 22, 21], 1); rect(24, 22, 3, 1, 3); rect(22, 23, 4, 1, 3); break;
    case "acqua":
      stars(); disc(8, 5, 3, 5); water(14);
      for (let x = 4; x < 27; x++) rect(x, 8 - Math.floor((27 - x) / 9), 1, 1 + Math.floor((27 - x) / 8), 2);
      ridge([24, 24, 21, 17, 19], 0);
      rect(27, 7, 4, 12, 5); rect(27, 12, 4, 2, 3); rect(26, 6, 6, 2, 1);
      rect(27, 6, 4, 1, 4); rect(27, 4, 4, 1, 3); rect(28, 3, 2, 1, 3);
      rect(28, 16, 2, 3, 1); rect(25, 19, 9, 2, 2); break;
    case "dark-blue":
      stars(); disc(31, 5, 3, 5); disc(33, 4, 3, 0);
      ridge([20, 11, 18, 9, 19, 14], 1); ridge([23, 18, 22, 16, 21], 2);
      disc(20, 13, 6, 3); rect(13, 14, 15, 7, 1); rect(14, 14, 13, 1, 5);
      rect(19, 7, 2, 7, 2); rect(18, 17, 4, 4, 0); rect(15, 17, 2, 2, 4); rect(24, 17, 2, 2, 4);
      ridge([24, 22, 23, 21, 24], 0); break;
    case "amethyst":
      stars(); disc(25, 8, 6, 3); disc(23, 7, 4, 5);
      for (let x = 13; x <= 37; x++) rect(x, 13 - Math.floor((x - 13) / 3), 2, 1, 4);
      ridge([20, 16, 21, 18, 22], 1); ridge([24, 22, 17, 23, 20], 2);
      rect(5, 18, 2, 5, 3); rect(4, 20, 4, 1, 5); rect(32, 21, 3, 1, 3); break;
    case "copper":
      disc(29, 7, 5, 4); ridge([16, 13, 16, 12, 17], 1);
      rect(0, 12, 9, 9, 2); rect(2, 10, 6, 2, 3); rect(29, 15, 11, 6, 2); rect(32, 12, 8, 3, 3);
      ridge([21, 19, 22, 18, 21], 3); ridge([23, 22, 21, 24, 22], 2);
      rect(14, 14, 2, 8, 0); rect(11, 16, 2, 4, 0); rect(12, 19, 3, 1, 0); rect(18, 15, 2, 4, 0); rect(16, 18, 3, 1, 0); break;
    case "rose":
      disc(30, 6, 4, 4); ridge([17, 12, 17, 14, 18], 1); rect(0, 20, 40, 4, 2);
      rect(9, 10, 2, 12, 3); rect(29, 10, 2, 12, 3); rect(9, 9, 22, 2, 3);
      rect(13, 7, 14, 2, 3); rect(17, 6, 6, 1, 3);
      for (const [x, y] of [[9, 8], [13, 7], [19, 5], [26, 7], [29, 9], [8, 14], [30, 16]] as const) { disc(x, y, 2, 2); dot(x, y, 5); }
      for (let y = 20; y < 24; y++) rect(19 - (y - 20), y, 2 + 2 * (y - 20), 1, 4);
      pine(3, 14, 7, 1); pine(36, 13, 8, 1); break;
    default:
      stars(); disc(29, 5, 3, 4); disc(31, 4, 3, 0);
      for (const [x, y, w] of [[0, 13, 7], [7, 10, 6], [14, 14, 5], [20, 9, 8], [30, 12, 7], [37, 15, 3]] as const) {
        rect(x, y, w, 24 - y, 1); rect(x, y, w, 1, 2);
        for (let yy = y + 3; yy < 22; yy += 3) for (let xx = x + 2; xx < x + w - 1; xx += 3) rect(xx, yy, 1, 1, (xx + yy) % 3 ? 4 : 3);
      }
      rect(23, 5, 1, 4, 2); water(22);
  }
  return { width: W, height: H, pixels };
}
export function renderPixelScene(scene: PixelScene, maxWidth: number, maxRows: number): readonly string[] {
  if (maxWidth < 1 || maxRows < 1) return [];
  const scale = Math.min(1, maxWidth / scene.width, maxRows * 2 / scene.height);
  const width = Math.max(1, Math.floor(scene.width * scale)), height = Math.max(2, Math.floor(scene.height * scale / 2) * 2);
  const color = (hex: string, bg: boolean) => `\x1b[${bg ? 48 : 38};2;${parseInt(hex.slice(0, 2), 16)};${parseInt(hex.slice(2, 4), 16)};${parseInt(hex.slice(4, 6), 16)}m`;
  const pixel = (x: number, y: number) => scene.pixels[Math.min(scene.height - 1, Math.floor(y * scene.height / height)) * scene.width + Math.min(scene.width - 1, Math.floor(x * scene.width / width))]!;
  return Array.from({ length: height / 2 }, (_, row) => {
    let line = "", previous = "";
    for (let x = 0; x < width; x++) {
      const top = pixel(x, row * 2), bottom = pixel(x, row * 2 + 1), pair = top + bottom;
      if (pair !== previous) { line += color(top, false) + color(bottom, true); previous = pair; }
      line += "▀";
    }
    return line + "\x1b[0m";
  });
}
