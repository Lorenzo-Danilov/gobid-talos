const extensions = new Set("ts tsx js jsx mjs cjs mts cts py pyi rs go java kt swift c cpp cc h hpp cs fs php rb sh bash zsh fish ps1 bat cmd html css scss sass less vue svelte astro json jsonc jsonl yaml yml toml ini cfg conf xml sql graphql prisma md mdx rst txt log csv ipynb lock svg png jpg jpeg webp gif pdf docx xlsx zip gz wasm".split(" "));
const special = /^(?:Dockerfile(?:\.[\w.-]+)?|Makefile|LICENSE|README|Justfile|Gemfile|Procfile|\.env(?:\.[\w.-]+)?|\.(?:gitignore|gitattributes|dockerignore|editorconfig|npmrc|nvmrc))$/i;

export const FILE_TOKEN = /(?<![\p{L}\p{N}_@.\/:\\-])(?:[A-Za-z]:[\\/]|~[\\/]|\.{1,2}[\\/]|\/)?(?:[\p{L}\p{N}_@.+-]+[\\/])*[\p{L}\p{N}_@.+-]+(?::\d+(?::\d+)?)?/gu;

export function isFileReference(value: string): boolean {
  let path = value.replace(/^<|>$/g, "");
  const fileUrl = path.startsWith("file:");
  if (fileUrl) { try { path = decodeURIComponent(new URL(path).pathname); } catch { return false; } }
  path = path.replace(/#.*$/, "").replace(/:\d+(?::\d+)?$/, "");
  if (/^(?:https?:|mailto:|www\.)/i.test(path) || /[<>{}|;&=@]/.test(path) || !fileUrl && /\s/.test(path)) return false;
  const name = path.replace(/\\/g, "/").split("/").at(-1)!;
  const extension = /\.([\w]+)$/.exec(name)?.[1]?.toLowerCase();
  return special.test(name) || !!extension && (extensions.has(extension) || /[\\/]/.test(path));
}

export function fileReferenceColor(reference: string, mode: "dark" | "light" = "dark"): string {
  const extension = /\.([\w]+)(?::\d+(?::\d+)?)?$/.exec(reference)?.[1]?.toLowerCase() ?? "";
  const category = /^(ts|tsx|mts|cts)$/.test(extension) ? 0 : /^(js|jsx|mjs|cjs)$/.test(extension) ? 1
    : /^(py|pyi|sh|bash|zsh)$/.test(extension) ? 2 : /^(json|jsonc|yaml|yml|toml|ini|env)$/.test(extension) ? 3 : 4;
  const palette = mode === "light" ? ["44;88;139", "120;86;23", "37;104;76", "134;73;91", "99;78;139"]
    : ["156;185;209", "207;189;145", "154;190;173", "205;163;181", "184;169;205"];
  return `\x1b[38;2;${palette[category]}m`;
}
