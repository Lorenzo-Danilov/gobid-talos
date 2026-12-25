export type Translator = (italian: string, english: string, values?: Readonly<Record<string, string | number>>) => string;

export const inItalian: Translator = (italian, _english, values) =>
  values ? italian.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match)) : italian;

let current: Translator = inItalian;
export function setInterfaceTranslator(translator: Translator): void { current = translator; }
export const interfaceText: Translator = (italian, english, values) => current(italian, english, values);
