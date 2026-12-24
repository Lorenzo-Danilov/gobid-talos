export type Translator = (italian: string, english: string, values?: Readonly<Record<string, string | number>>) => string;

export const inItalian: Translator = (italian, _english, values) =>
  values ? italian.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match)) : italian;
