import type { ArchitectureMap } from "../gobidgroup/architecture-map.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption, type SelectOption } from "./selector.js";
import { tr, getLanguage } from "./i18n.js";
import { plainText } from "./terminal-text.js";

type Section = "modules" | "dependencies" | "cycles" | "entry" | "hotspots" | "external";
const number = (value: number) => value.toLocaleString(getLanguage());
const clean = (value: string) => plainText(value).replace(/\s+/g, " ").trim();
const sectionTitle = (section: Section) => ({ modules: tr("Moduli", "Modules"), dependencies: tr("Dipendenze interne", "Internal dependencies"),
  cycles: tr("Cicli", "Cycles"), entry: "Entry points", hotspots: tr("File più grandi", "Largest files"), external: tr("Dipendenze esterne", "External dependencies") })[section];

export function architectureRows(map: ArchitectureMap, section: Section, columns: number): readonly SelectOption<string>[] {
  if (section === "modules") return map.modules.map(module => ({ key: module.id, value: module.id, label: clean(module.id),
    detail: `${number(module.files).padStart(5)} file   ${number(module.loc).padStart(8)} LOC${columns >= 90 ? `   ${number(module.exports).padStart(5)} export` : ""}`,
    hint: `${module.testFiles} test · ${map.dependencies.filter(dependency => dependency.from === module.id).length} ${sectionTitle("dependencies").toLowerCase()}` }));
  if (section === "dependencies") return map.dependencies.map((edge, index) => ({ key: String(index), value: String(index),
    label: clean(edge.from), detail: `→ ${clean(edge.to)}`, hint: `${number(edge.count)} import` }));
  if (section === "cycles") return map.cycles.map((cycle, index) => ({ key: String(index), value: String(index),
    label: `${index + 1}`, detail: `${cycle.length} ${sectionTitle("modules").toLowerCase()}`, hint: cycle.map(clean).join(" → ") }));
  if (section === "entry") return map.entryPoints.map((entry, index) => ({ key: String(index), value: String(index), label: clean(entry.file), detail: clean(entry.reason) }));
  if (section === "hotspots") return map.hotspots.map(file => ({ key: file.file, value: file.file, label: clean(file.file), detail: `${number(file.loc)} LOC` }));
  return map.externals.map(pkg => ({ key: pkg.module, value: pkg.module, label: clean(pkg.module), detail: `${number(pkg.count)} import` }));
}

export async function showArchitectureMenu(map: ArchitectureMap, opts: {
  ctl: InputControl; theme: TuiTheme; terminalColumns(): number; signal: AbortSignal;
}): Promise<void> {
  const common = { ...opts, commandList: true, wide: true, fullHeight: true, striped: true, accentRows: true, labelRatio: .42 };
  const sections: readonly Section[] = ["modules", "dependencies", "cycles", "entry", "hotspots", "external"];
  const counts = { modules: map.modules.length, dependencies: map.dependencies.length, cycles: map.cycles.length,
    entry: map.entryPoints.length, hotspots: map.hotspots.length, external: map.externals.length };
  let current: Section = "modules";
  while (!opts.signal.aborted) {
    const selected: SelectOption<Section> | null = await selectOption<Section>({ ...common, title: `/arch · ${clean(map.rootName)}`, currentKey: current,
      hint: `${number(map.files)} file · ${number(map.loc)} LOC${map.truncated ? ` · ${tr("Analisi parziale", "Partial scan")}` : ""}`,
      options: sections.map(section => ({ key: section, value: section, label: sectionTitle(section), detail: number(counts[section]) })) });
    if (!selected) return;
    current = selected.value;
    let currentKey: string | undefined;
    while (!opts.signal.aborted) {
      const item = await selectOption({ ...common, title: `/arch · ${sectionTitle(current)}`, currentKey, filterable: true,
        options: architectureRows(map, current, opts.terminalColumns()) });
      if (!item) break;
      currentKey = item.key;
      if (current === "modules") {
        const module = map.modules.find(module => module.id === item.value)!;
        const rows: SelectOption<string>[] = [
          { label: "File", detail: number(module.files), value: "files" },
          { label: "LOC", detail: number(module.loc), value: "loc" },
          { label: "Export", detail: number(module.exports), value: "exports" },
          { label: "Test", detail: number(module.testFiles), value: "tests" },
          ...map.dependencies.filter(edge => edge.from === module.id || edge.to === module.id).map((edge, index) => ({
            label: `${edge.from === module.id ? "→" : "←"} ${clean(edge.from === module.id ? edge.to : edge.from)}`,
            detail: `${number(edge.count)} import`, value: String(index),
          })),
        ];
        while (!opts.signal.aborted && await selectOption({ ...common, title: `/arch · ${clean(module.id)}`, options: rows })) { }
      } else {
        const detail = current === "cycles" ? map.cycles[Number(item.value)]!.map(clean).join("\n→ ")
          : `${item.label}\n\n${item.detail}\n\n${item.hint ?? ""}`;
        await selectOption({ ...common, title: `/arch · ${sectionTitle(current)}`, messageView: true, initialDetails: true,
          options: [{ label: "", detail, value: "back" }] });
      }
    }
  }
}
