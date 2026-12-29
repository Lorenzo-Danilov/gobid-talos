export type ExportRule = string;
export type ImportResolve = "path" | "module" | "dir" | "rust-mod";

export interface SymbolRuleSpec {
  readonly pattern: string | RegExp;
  readonly kind?: string;
  readonly name?: number;
  readonly kindGroup?: number;
  readonly container?: number;
  readonly scope?: "any" | "top" | "member";
  readonly opens?: "container" | "namespace";
  readonly symbol?: boolean;
  readonly exported?: ExportRule;
}

export interface ImportRuleSpec {
  readonly pattern: string | RegExp;
  readonly group?: number;
  readonly resolve: ImportResolve;
}

export interface ImportBlockSpec {
  readonly start: string | RegExp;
  readonly end: string | RegExp;
  readonly line: string | RegExp;
  readonly group?: number;
  readonly resolve: ImportResolve;
}

export interface LanguageSpec {
  readonly id: string;
  readonly extensions: readonly string[];
  readonly parser?: "ts" | "python";
  readonly lineComments?: readonly string[];
  readonly blockComments?: readonly (readonly [string, string])[];
  readonly quotes?: readonly string[];
  readonly charLiterals?: boolean;
  readonly blocks?: "braces" | "indent";
  readonly exported?: ExportRule;
  readonly tests?: string | RegExp;
  readonly stopNames?: readonly string[];
  readonly symbols?: readonly SymbolRuleSpec[];
  readonly imports?: readonly ImportRuleSpec[];
  readonly importBlock?: ImportBlockSpec;
}

const r = (parts: TemplateStringsArray, ...values: string[]): RegExp => new RegExp(String.raw(parts, ...values));

const C_COMMENTS = { lineComments: ["//"], blockComments: [["/*", "*/"]] as const };
const PUB = String.raw`(?:pub(?:\([^)]*\))?\s+)?`;
const JAVA_STOP = ["if", "for", "while", "switch", "catch", "return", "new", "else", "synchronized", "throw", "super", "this", "do", "try"];

export const LANGUAGES: readonly LanguageSpec[] = [
  { id: "typescript", extensions: [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"], parser: "ts" },
  { id: "python", extensions: [".py", ".pyi"], parser: "python" },
  {
    id: "rust", extensions: [".rs"], ...C_COMMENTS, quotes: ['"'], charLiterals: true, blocks: "braces",
    exported: String.raw`\bpub\b`, tests: /(^|\/)(tests|benches)\/|_test\.rs$/,
    symbols: [
      { pattern: r`^\s*${PUB}(?:(?:const|async|unsafe|extern(?:\s+"[^"]*")?)\s+)*fn\s+([A-Za-z_]\w*)`, kind: "function" },
      { pattern: r`^\s*${PUB}struct\s+([A-Za-z_]\w*)`, kind: "struct" },
      { pattern: r`^\s*${PUB}enum\s+([A-Za-z_]\w*)`, kind: "enum" },
      { pattern: r`^\s*${PUB}(?:unsafe\s+)?trait\s+([A-Za-z_]\w*)`, kind: "trait", opens: "container" },
      { pattern: r`^\s*${PUB}type\s+([A-Za-z_]\w*)`, kind: "type" },
      { pattern: r`^\s*${PUB}(?:const|static)\s+(?:mut\s+)?([A-Za-z_]\w*)\s*:`, kind: "const" },
      { pattern: r`^\s*macro_rules!\s*([A-Za-z_]\w*)`, kind: "macro", exported: "always" },
      { pattern: r`^\s*(?:unsafe\s+)?impl\b(?:\s*<[^{]*?>)?\s+(?:[^{]*?\s+for\s+)?&?(?:[\w:]+::)?([A-Za-z_]\w*)`, opens: "container", symbol: false },
      { pattern: r`^\s*${PUB}mod\s+([A-Za-z_]\w*)\s*\{`, kind: "module", opens: "namespace" },
    ],
    imports: [
      { pattern: r`^\s*${PUB}use\s+((?:::)?[\w:]+(?:\{[^}]*\})?)`, resolve: "module" },
      { pattern: r`^\s*${PUB}mod\s+([A-Za-z_]\w*)\s*;`, resolve: "rust-mod" },
    ],
  },
  {
    id: "go", extensions: [".go"], ...C_COMMENTS, quotes: ["`", '"', "'"], blocks: "braces", exported: "capital", tests: /_test\.go$/,
    symbols: [
      { pattern: r`^func\s*\(\s*(?:\w+\s+)?\*?\s*([A-Za-z_]\w*)(?:\[[^\]]*\])?\s*\)\s*([A-Za-z_]\w*)`, kind: "method", name: 2, container: 1, scope: "top" },
      { pattern: r`^func\s+([A-Za-z_]\w*)`, kind: "function" },
      { pattern: r`^type\s+([A-Za-z_]\w*)(?:\[[^\]]*\])?\s+struct\b`, kind: "struct" },
      { pattern: r`^type\s+([A-Za-z_]\w*)(?:\[[^\]]*\])?\s+interface\b`, kind: "interface" },
      { pattern: r`^type\s+([A-Za-z_]\w*)`, kind: "type" },
      { pattern: r`^const\s+([A-Za-z_]\w*)`, kind: "const" },
      { pattern: r`^var\s+([A-Za-z_]\w*)`, kind: "variable" },
    ],
    imports: [{ pattern: r`^\s*import\s+(?:[\w.]+\s+)?"([^"]+)"`, resolve: "dir" }],
    importBlock: { start: r`^\s*import\s*\(`, end: r`^\s*\)`, line: r`^\s*(?:[\w.]+\s+)?"([^"]+)"`, resolve: "dir" },
  },
  {
    id: "java", extensions: [".java"], ...C_COMMENTS, quotes: ['"""', '"', "'"], blocks: "braces",
    exported: String.raw`\bpublic\b`, tests: /(^|\/)src\/test\/|Tests?\.java$/, stopNames: JAVA_STOP,
    symbols: [
      { pattern: r`^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|protected|private|abstract|final|static|sealed|non-sealed|strictfp)\s+)*(class|interface|enum|record|@interface)\s+([A-Za-z_]\w*)`, kind: "class", kindGroup: 1, name: 2, opens: "container" },
      { pattern: r`^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|protected|private|static|final|abstract|synchronized|native|default|strictfp)\s+)*(?:<[^>]+>\s+)?(?:[\w<>\[\],.?]+\s+)?([A-Za-z_]\w*)\s*\(`, kind: "method", scope: "member" },
    ],
    imports: [{ pattern: r`^\s*import\s+(?:static\s+)?([\w.]+)`, resolve: "module" }],
  },
  {
    id: "kotlin", extensions: [".kt", ".kts"], ...C_COMMENTS, quotes: ['"""', '"', "'"], blocks: "braces",
    exported: String.raw`!\b(?:private|internal)\b`, tests: /(^|\/)src\/test\/|Tests?\.kt$/,
    symbols: [
      { pattern: r`^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|private|internal|protected|open|abstract|sealed|data|enum|annotation|inner|value|inline|final|companion)\s+)*(class|interface|object)\s+([A-Za-z_]\w*)`, kind: "class", kindGroup: 1, name: 2, opens: "container" },
      { pattern: r`^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|private|internal|protected|open|override|abstract|suspend|inline|operator|infix|tailrec|external|final)\s+)*fun\s+(?:<[^>]+>\s*)?(?:[\w.]+\.)?([A-Za-z_]\w*)\s*\(`, kind: "function" },
      { pattern: r`^(?:(?:public|private|internal|const)\s+)*(?:val|var)\s+([A-Za-z_]\w*)`, kind: "const", scope: "top" },
    ],
    imports: [{ pattern: r`^\s*import\s+([\w.]+)`, resolve: "module" }],
  },
  {
    id: "scala", extensions: [".scala", ".sc"], ...C_COMMENTS, quotes: ['"""', '"', "'"], blocks: "braces",
    exported: String.raw`!\bprivate\b`, tests: /(^|\/)src\/test\/|(Spec|Test|Suite)\.scala$/,
    symbols: [
      { pattern: r`^\s*(?:(?:private|protected|final|sealed|abstract|implicit|lazy|override|case)\s+)*(class|trait|object|enum)\s+([A-Za-z_]\w*)`, kind: "class", kindGroup: 1, name: 2, opens: "container" },
      { pattern: r`^\s*(?:(?:private|protected|final|override|implicit|inline)\s+)*def\s+([A-Za-z_]\w*)`, kind: "function" },
    ],
    imports: [{ pattern: r`^\s*import\s+([\w.]+)`, resolve: "module" }],
  },
  {
    id: "csharp", extensions: [".cs"], ...C_COMMENTS, quotes: ['"', "'"], blocks: "braces",
    exported: String.raw`\bpublic\b`, tests: /(^|\/)tests?\/|Tests?\.cs$/i,
    stopNames: [...JAVA_STOP, "using", "foreach", "lock", "fixed", "nameof", "typeof", "sizeof", "default", "when", "get", "set"],
    symbols: [
      { pattern: r`^\s*namespace\s+([\w.]+)\s*\{?\s*$`, opens: "namespace", symbol: false },
      { pattern: r`^\s*(?:\[[^\]]*\]\s*)*(?:(?:public|private|protected|internal|static|abstract|sealed|partial|readonly|unsafe|new|file|ref)\s+)*(class|interface|struct|enum|record)(?:\s+(?:class|struct))?\s+([A-Za-z_]\w*)`, kind: "class", kindGroup: 1, name: 2, opens: "container" },
      { pattern: r`^\s*(?:\[[^\]]*\]\s*)*(?:(?:public|private|protected|internal|static|virtual|override|abstract|sealed|async|extern|unsafe|new|partial|readonly)\s+)*(?:[\w<>\[\],.?]+\s+)?([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(`, kind: "method", scope: "member" },
    ],
    imports: [{ pattern: r`^\s*(?:global\s+)?using\s+(?:static\s+)?([\w.]+)\s*;`, resolve: "module" }],
  },
  {
    id: "c-cpp", extensions: [".c", ".h", ".cc", ".cpp", ".cxx", ".c++", ".hpp", ".hh", ".hxx", ".ino"], ...C_COMMENTS, quotes: ['"', "'"], blocks: "braces",
    exported: String.raw`!\bstatic\b`, tests: /(^|\/)tests?\/|_test\.(c|cc|cpp)$|(^|\/)test_\w+\.(c|cc|cpp)$/,
    stopNames: ["if", "for", "while", "switch", "return", "sizeof", "else", "do", "case", "catch", "delete", "new", "throw", "defined", "alignof", "decltype", "static_assert"],
    symbols: [
      { pattern: r`^\s*(?:inline\s+)?namespace\s+([\w:]+)\s*\{`, opens: "namespace", symbol: false },
      { pattern: r`^\s*(?:template\s*<[^>]*>\s*)?(class|struct|union|enum(?:\s+class)?)\s+(?:\w+\s+)*?([A-Za-z_]\w*)\s*(?:final\s*)?(?::[^;{]*)?\{?\s*$`, kind: "class", kindGroup: 1, name: 2, opens: "container" },
      { pattern: r`^\s*#\s*define\s+([A-Za-z_]\w*)`, kind: "macro", exported: "always" },
      { pattern: r`^\s*typedef\b.*?([A-Za-z_]\w*)\s*;\s*$`, kind: "type" },
      { pattern: r`^[A-Za-z_][\w:<>,\s*&]*?[\s*&]([A-Za-z_][\w:~]*)\s*\([^;]*$`, kind: "function" },
    ],
    imports: [{ pattern: r`^\s*#\s*include\s*"([^"]+)"`, resolve: "path" }],
  },
  {
    id: "ruby", extensions: [".rb", ".rake"], lineComments: ["#"], blockComments: [["=begin", "=end"]], quotes: ['"', "'"], blocks: "indent",
    exported: "always", tests: /(^|\/)(spec|test)\/|_(spec|test)\.rb$/,
    symbols: [
      { pattern: r`^\s*(class|module)\s+([A-Z][\w:]*)`, kind: "class", kindGroup: 1, name: 2, opens: "container" },
      { pattern: r`^\s*def\s+(self\.)?([A-Za-z_]\w*[?!=]?)`, kind: "function", name: 2 },
      { pattern: r`^\s*([A-Z][A-Z0-9_]*)\s*=(?!=)`, kind: "const" },
    ],
    imports: [
      { pattern: r`^\s*require_relative\s*\(?\s*['"]([^'"]+)`, resolve: "path" },
      { pattern: r`^\s*require\s*\(?\s*['"]([^'"]+)`, resolve: "module" },
    ],
  },
  {
    id: "php", extensions: [".php"], lineComments: ["//", "#"], blockComments: [["/*", "*/"]], quotes: ['"', "'"], blocks: "braces",
    exported: String.raw`!\b(?:private|protected)\b`, tests: /(^|\/)tests?\/|Test\.php$/,
    symbols: [
      { pattern: r`^\s*namespace\s+([\w\\]+)\s*\{`, opens: "namespace", symbol: false },
      { pattern: r`^\s*(?:(?:abstract|final|readonly)\s+)*(class|interface|trait|enum)\s+([A-Za-z_]\w*)`, kind: "class", kindGroup: 1, name: 2, opens: "container" },
      { pattern: r`^\s*(?:(?:public|private|protected|static|abstract|final)\s+)*function\s+&?([A-Za-z_]\w*)`, kind: "function" },
      { pattern: r`^\s*(?:(?:public|private|protected|final)\s+)*const\s+([A-Z_][A-Z0-9_]*)`, kind: "const" },
    ],
    imports: [
      { pattern: r`^\s*use\s+([\w\\]+)`, resolve: "module" },
      { pattern: r`\b(?:require|include)(?:_once)?\s*\(?[^'";]*['"]([^'"]+\.php)['"]`, resolve: "path" },
    ],
  },
  {
    id: "swift", extensions: [".swift"], ...C_COMMENTS, quotes: ['"""', '"'], blocks: "braces",
    exported: String.raw`!\b(?:private|fileprivate)\b`, tests: /(^|\/)Tests?\/|Tests?\.swift$/,
    symbols: [
      { pattern: r`^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|private|fileprivate|internal|open|final|indirect)\s+)*(class|struct|enum|protocol|actor)\s+([A-Za-z_]\w*)`, kind: "class", kindGroup: 1, name: 2, opens: "container" },
      { pattern: r`^\s*(?:(?:public|private|fileprivate|internal)\s+)?extension\s+([A-Za-z_][\w.]*)`, opens: "container", symbol: false },
      { pattern: r`^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|private|fileprivate|internal|open|final|static|class|override|mutating|nonmutating|convenience|required)\s+)*func\s+([A-Za-z_]\w*)`, kind: "function" },
      { pattern: r`^(?:(?:public|private|fileprivate|internal)\s+)?(?:let|var)\s+([A-Za-z_]\w*)`, kind: "const", scope: "top" },
    ],
  },
];
