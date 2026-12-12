const LETTERS: Readonly<Record<string, readonly string[]>> = {
  t: [" ▄  ", "▀█▀▀", " █  ", " ▀▀▀"],
  a: ["    ", "▀▀▀█", "█▀▀█", "▀▀▀▀"],
  l: ["▄ ", "█ ", "█ ", "▀▀"],
  o: ["    ", "█▀▀█", "█  █", "▀▀▀▀"],
  s: ["    ", "█▀▀▀", "▀▀▀█", "▀▀▀▀"],
};

export const TALOS_WORDMARK: readonly string[] = [0, 1, 2, 3]
  .map(row => [..."talos"].map(letter => LETTERS[letter]![row]!).join(" "));

export const TALOS_WORDMARK_WIDTH = Math.max(...TALOS_WORDMARK.map(line => [...line].length));
