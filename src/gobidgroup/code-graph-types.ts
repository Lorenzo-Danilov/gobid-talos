export type SymbolKind =
  | "function"
  | "class"
  | "interface"
  | "type"
  | "enum"
  | "const"
  | "variable"
  | "method"
  | "unknown";

export interface CodeSymbol {
  readonly id: string;
  readonly name: string;
  readonly kind: SymbolKind;
  readonly file: string;
  readonly exported: boolean;
  readonly line: number;
  readonly signature: string;
}

export interface CodeImport {
  readonly file: string;
  readonly module: string;
  readonly names: readonly string[];
  readonly external: boolean;
}

export interface CodeEdge {
  readonly from: string;
  readonly to: string;
}

export interface TestMapping {
  readonly testFile: string;
  readonly covers: readonly string[];
  readonly symbols: readonly string[];
}

export interface FeatureArea {
  readonly id: string;
  readonly label: string;
  readonly files: readonly string[];
}

export interface ParsedFile {
  readonly file: string;
  readonly symbols: readonly CodeSymbol[];
  readonly imports: readonly CodeImport[];
  readonly isTest: boolean;
}


export type CodeEventType =
  | "code.symbol.changed"
  | "code.file.touched"
  | "code.import.added"
  | "code.api.changed"
  | "code.contract.changed"
  | "code.test.failed"
  | "code.test.passed";

export type SymbolChange = "added" | "modified" | "removed";

export interface CodeEvent {
  readonly type: CodeEventType;
  readonly file: string;
  readonly symbol?: CodeSymbol;
  readonly change?: SymbolChange;
  readonly previousSignature?: string;
  readonly import?: CodeImport;
  readonly apiAdded?: readonly string[];
  readonly apiRemoved?: readonly string[];
  readonly testFile?: string;
  readonly covers?: readonly string[];
  readonly message?: string;
  readonly area?: string;
  readonly note?: string;
  readonly digest?: string;
  readonly at: number;
}

export interface CodeFileSnapshot {
  readonly symbols: readonly CodeSymbol[];
  readonly imports: readonly CodeImport[];
  readonly digest: string;
}


export function symbolId(file: string, name: string): string {
  return `${file}#${name}`;
}

export function codeActionLabel(type: CodeEventType): string {
  switch (type) {
    case "code.symbol.changed": return "simbolo-cambiato";
    case "code.file.touched": return "file-toccato";
    case "code.import.added": return "import-aggiunto";
    case "code.api.changed": return "api-cambiata";
    case "code.contract.changed": return "contratto-cambiato";
    case "code.test.failed": return "test-fallito";
    case "code.test.passed": return "test-passato";
  }
}

export function isPublicName(name: string): boolean {
  return !!name && !name.startsWith("_");
}

export function featureAreaOf(file: string): string {
  const norm = file.replace(/\\/g, "/").replace(/^\.\//, "");
  const parts = norm.split("/").filter(Boolean);
  if (parts.length <= 1) return "root";
  let i = 0;
  if (parts[0] === "src") i = 1;
  return parts[i] ?? "root";
}
