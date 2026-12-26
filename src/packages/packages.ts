import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { isDirectory } from "../core/fs-checks.js";
import { safeMode } from "../core/safe-mode.js";


export interface PackageResources {
  readonly skills: readonly string[];
  readonly prompts: readonly string[];
  readonly themeDirs: readonly string[];
  readonly extensions: readonly string[];
}

interface PackageManifest {
  readonly skills?: readonly string[];
  readonly prompts?: readonly string[];
  readonly themes?: readonly string[];
  readonly extensions?: readonly string[];
}

interface PiPackageFilter extends PackageManifest {
  readonly source: string;
  readonly autoload?: boolean;
}

type PiPackageEntry = string | PiPackageFilter;

export interface ResolvePackageOptions {
  readonly cwd?: string;
  readonly projectTrusted?: boolean;
  readonly homeDir?: string;
}

function emptyResources(): PackageResources {
  return { skills: [], prompts: [], themeDirs: [], extensions: [] };
}

function stringArray(value: unknown): readonly string[] | undefined {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : undefined;
}

function manifestFrom(value: unknown): PackageManifest | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  return {
    skills: stringArray(row["skills"]),
    prompts: stringArray(row["prompts"]),
    themes: stringArray(row["themes"]),
    extensions: stringArray(row["extensions"]),
  };
}

function readManifest(dir: string): PackageManifest | undefined {
  const pkgJson = join(dir, "package.json");
  if (!existsSync(pkgJson)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(pkgJson, "utf8")) as Record<string, unknown>;
    return manifestFrom(raw["talos"]) ?? manifestFrom(raw["pi"]);
  } catch {
    return undefined;
  }
}

function isFile(path: string): boolean {
  try { return statSync(path).isFile(); } catch { return false; }
}

function walkAccepted(root: string, accept: (path: string) => boolean, depth = 8): readonly string[] {
  if (!existsSync(root)) return [];
  if (isFile(root)) return accept(root) ? [root] : [];
  if (!isDirectory(root) || depth < 0) return [];
  const out: string[] = [];
  let entries: string[] = [];
  try { entries = readdirSync(root); } catch { return out; }
  for (const entry of entries.sort()) {
    if (entry === "node_modules" && basename(root) !== "node_modules") continue;
    const full = join(root, entry);
    if (isDirectory(full)) out.push(...walkAccepted(full, accept, depth - 1));
    else if (accept(full)) out.push(full);
  }
  return out;
}

function conventionSkills(root: string): readonly string[] {
  const out: string[] = [];
  if (!existsSync(root)) return out;
  if (isFile(root)) return root.toLowerCase().endsWith(".md") ? [root] : [];
  if (existsSync(join(root, "SKILL.md"))) return [root];
  let entries: string[] = [];
  try { entries = readdirSync(root); } catch { return out; }
  for (const entry of entries.sort()) {
    const full = join(root, entry);
    if (isDirectory(full)) out.push(...conventionSkills(full));
    else if (entry.toLowerCase().endsWith(".md")) out.push(full);
  }
  return out;
}

function globRegex(pattern: string): RegExp {
  const normalized = pattern.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\+/, "");
  let source = "";
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index]!;
    if (char === "*" && normalized[index + 1] === "*") { source += ".*"; index += 1; }
    else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else source += char.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
  }
  return new RegExp(`^${source}(?:/.*)?$`, "i");
}

function matchesFilters(root: string, path: string, filters: readonly string[] | undefined): boolean {
  if (filters === undefined) return true;
  if (!filters.length) return false;
  const rel = relative(root, path).replace(/\\/g, "/");
  const positive = filters.filter((item) => !item.startsWith("!") && !item.startsWith("-") && !item.startsWith("+"));
  let included = positive.length === 0 || positive.some((item) => globRegex(item).test(rel));
  for (const item of filters) {
    if ((item.startsWith("!") || item.startsWith("-")) && globRegex(item.slice(1)).test(rel)) included = false;
    if (item.startsWith("+") && globRegex(item).test(rel)) included = true;
  }
  return included;
}

function staticGlobRoot(root: string, pattern: string): string {
  const clean = pattern.replace(/^\+/, "").replace(/\\/g, "/");
  const wildcard = clean.search(/[?*]/);
  if (wildcard < 0) return isAbsolute(clean) ? clean : join(root, clean);
  const slash = clean.slice(0, wildcard).lastIndexOf("/");
  const prefix = slash < 0 ? "." : clean.slice(0, slash);
  return isAbsolute(prefix) ? prefix : join(root, prefix);
}

function rootsForManifest(root: string, values: readonly string[] | undefined, fallback: string): readonly string[] {
  const entries = values === undefined ? [fallback] : values.filter((item) => !item.startsWith("!") && !item.startsWith("-"));
  return uniquePaths(entries.map((entry) => staticGlobRoot(root, entry)).filter(existsSync));
}

function resolveOne(root: string, filter?: PiPackageFilter): PackageResources {
  if (!existsSync(root)) return emptyResources();
  if (isFile(root)) {
    return /\.(?:ts|js|mjs)$/i.test(root)
      ? { ...emptyResources(), extensions: [root] }
      : emptyResources();
  }
  const manifest = readManifest(root);
  const skillSelection = manifest ? manifest.skills ?? [] : undefined;
  const promptSelection = manifest ? manifest.prompts ?? [] : undefined;
  const themeSelection = manifest ? manifest.themes ?? [] : undefined;
  const extensionSelection = manifest ? manifest.extensions ?? [] : undefined;
  const skills = rootsForManifest(root, skillSelection, "skills")
    .flatMap((path) => conventionSkills(path))
    .filter((path) => matchesFilters(root, path, skillSelection))
    .filter((path) => matchesFilters(root, path, filter?.skills));
  const prompts = rootsForManifest(root, promptSelection, "prompts")
    .flatMap((path) => walkAccepted(path, (file) => file.toLowerCase().endsWith(".md")))
    .filter((path) => matchesFilters(root, path, promptSelection))
    .filter((path) => matchesFilters(root, path, filter?.prompts));
  const themeFiles = rootsForManifest(root, themeSelection, "themes")
    .flatMap((path) => walkAccepted(path, (file) => file.toLowerCase().endsWith(".json")))
    .filter((path) => matchesFilters(root, path, themeSelection))
    .filter((path) => matchesFilters(root, path, filter?.themes));
  const extensions = rootsForManifest(root, extensionSelection, "extensions")
    .flatMap((path) => walkAccepted(path, (file) => /\.(?:ts|js|mjs)$/i.test(file)))
    .filter((path) => matchesFilters(root, path, extensionSelection))
    .filter((path) => matchesFilters(root, path, filter?.extensions));
  return { skills, prompts, themeDirs: themeFiles, extensions };
}

function readPiSettings(file: string): readonly PiPackageEntry[] {
  if (!existsSync(file)) return [];
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    return (Array.isArray(raw["packages"]) ? raw["packages"] : []).filter((entry): entry is PiPackageEntry =>
      typeof entry === "string" || Boolean(entry && typeof entry === "object" && typeof (entry as Record<string, unknown>)["source"] === "string"));
  } catch {
    return [];
  }
}

function npmName(source: string): string {
  const spec = source.replace(/^npm:/, "");
  if (spec.startsWith("@")) {
    const slash = spec.indexOf("/");
    const version = spec.indexOf("@", slash + 1);
    return version < 0 ? spec : spec.slice(0, version);
  }
  const version = spec.indexOf("@");
  return version < 0 ? spec : spec.slice(0, version);
}

function isNpmSource(source: string): boolean {
  return source.startsWith("npm:") || (!source.includes(":") && !source.startsWith(".") && !isAbsolute(source));
}

function gitRelativePath(source: string): string {
  let value = source.replace(/^git:/, "").replace(/^git@([^:]+):/, "$1/");
  value = value.replace(/^(?:https?|ssh|git):\/\/(?:git@)?/, "");
  const at = value.lastIndexOf("@");
  if (at > value.indexOf("/")) value = value.slice(0, at);
  return value.replace(/\.git$/, "").replace(/^\/+|\/+$/g, "");
}

function packageIdentity(entry: PiPackageEntry, settingsDir: string): string {
  const source = typeof entry === "string" ? entry : entry.source;
  if (isNpmSource(source)) {
    return "npm:" + npmName(source);
  }
  if (/^(?:git:|https?:|ssh:|git@)/.test(source)) return "git:" + gitRelativePath(source).toLowerCase();
  return "local:" + resolve(settingsDir, source).toLowerCase();
}

function locatePiPackage(entry: PiPackageEntry, settingsDir: string, piRoot: string): string {
  const source = typeof entry === "string" ? entry : entry.source;
  if (isNpmSource(source)) {
    return join(piRoot, "npm", "node_modules", ...npmName(source).split("/"));
  }
  if (/^(?:git:|https?:|ssh:|git@)/.test(source)) return join(piRoot, "git", ...gitRelativePath(source).split("/"));
  return resolve(settingsDir, source);
}

function piEntries(cwd: string, trusted: boolean, home: string): readonly { entry: PiPackageEntry; root: string }[] {
  const globalRoot = join(home, ".pi", "agent");
  const projectRoot = join(cwd, ".pi");
  const merged = new Map<string, { entry: PiPackageEntry; root: string }>();
  const add = (file: string, root: string, project = false) => {
    const settingsDir = dirname(file);
    for (const entry of readPiSettings(file)) {
      const identity = packageIdentity(entry, settingsDir);
      const previous = merged.get(identity);
      if (project && typeof entry === "object" && entry.autoload === false) {
        if (!previous) continue;
        const base = typeof previous.entry === "string" ? { source: previous.entry } : previous.entry;
        const combine = (kind: keyof PackageManifest): readonly string[] | undefined => {
          const before = base[kind];
          const delta = entry[kind];
          return delta === undefined ? before : [...(before ?? []), ...delta];
        };
        merged.set(identity, {
          root: previous.root,
          entry: {
            source: base.source,
            skills: combine("skills"), prompts: combine("prompts"),
            themes: combine("themes"), extensions: combine("extensions"),
          },
        });
        continue;
      }
      merged.set(identity, { entry, root });
    }
  };
  add(join(globalRoot, "settings.json"), globalRoot);
  if (trusted) add(join(projectRoot, "settings.json"), projectRoot, true);
  return [...merged.values()];
}

function uniquePaths(values: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = resolve(value).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function resolvePackages(
  env: NodeJS.ProcessEnv,
  explicit: readonly string[] = [],
  options: ResolvePackageOptions = {},
): PackageResources {
  if (safeMode(env)) return emptyResources();
  const cwd = resolve(options.cwd ?? process.cwd());
  const home = options.homeDir ?? homedir();
  const trusted = options.projectTrusted !== false;
  const roots: { path: string; filter?: PiPackageFilter }[] = [];

  const talosHome = join(home, ".talos", "packages");
  if (existsSync(talosHome)) {
    for (const entry of readdirSync(talosHome).sort()) {
      const path = join(talosHome, entry);
      if (isDirectory(path)) roots.push({ path });
    }
  }
  const envEntries = (env["TALOS_PACKAGES"] ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  for (const source of [...envEntries, ...explicit]) {
    const fake: PiPackageEntry = source;
    const piRoot = isNpmSource(source) ? join(home, ".pi", "agent") : cwd;
    roots.push({ path: locatePiPackage(fake, cwd, piRoot) });
  }

  roots.push({ path: join(home, ".pi", "agent") });
  if (trusted) roots.push({ path: join(cwd, ".pi") });
  for (const row of piEntries(cwd, trusted, home)) {
    const settingsDir = row.root;
    const path = locatePiPackage(row.entry, settingsDir, row.root);
    roots.push({ path, ...(typeof row.entry === "object" ? { filter: row.entry } : {}) });
  }

  const skills: string[] = [];
  const prompts: string[] = [];
  const themeDirs: string[] = [];
  const extensions: string[] = [];
  for (const row of roots) {
    const resources = resolveOne(row.path, row.filter);
    skills.push(...resources.skills);
    prompts.push(...resources.prompts);
    themeDirs.push(...resources.themeDirs);
    extensions.push(...resources.extensions);
  }
  return {
    skills: uniquePaths(skills), prompts: uniquePaths(prompts),
    themeDirs: uniquePaths(themeDirs), extensions: uniquePaths(extensions),
  };
}
