export type Rgb = readonly [number, number, number];

export const fgRgb = (c: Rgb): string => `\x1b[38;2;${c[0]};${c[1]};${c[2]}m`;

export const bgRgb = (c: Rgb): string => `\x1b[48;2;${c[0]};${c[1]};${c[2]}m`;

export const sameRgb = (a: Rgb, b: Rgb): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

export const isMonochrome = (c: Rgb): boolean => Math.max(...c) - Math.min(...c) < 24;

const linear = (v: number): number => { const u = v / 255; return u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4; };

export const luminance = (c: Rgb): number => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);

export const mixRgb = (a: Rgb, b: Rgb, amount: number): Rgb => [0, 1, 2].map(i => Math.round(a[i]! + (b[i]! - a[i]!) * amount)) as unknown as Rgb;
