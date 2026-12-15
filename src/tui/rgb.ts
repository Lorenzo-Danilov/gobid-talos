export type Rgb = readonly [number, number, number];

export const fgRgb = (c: Rgb): string => `\x1b[38;2;${c[0]};${c[1]};${c[2]}m`;

export const mixRgb = (a: Rgb, b: Rgb, amount: number): Rgb => [0, 1, 2].map(i => Math.round(a[i]! + (b[i]! - a[i]!) * amount)) as unknown as Rgb;
