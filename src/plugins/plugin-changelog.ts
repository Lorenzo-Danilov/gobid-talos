import { closeSync, constants, fstatSync, openSync, readdirSync, readSync } from "node:fs";
import { join } from "node:path";
import { compareVersions } from "../core/release-notes.js";
import { redactSecrets } from "../core/secrets.js";
import { sanitizeText } from "../core/text-sanitize.js";
import { parseUpdateVersion } from "../core/update-check.js";

export interface PluginNews { readonly version: string; readonly text: string }

const FILE_NAME = /^(?:changelog|changes|history|release[-_ ]?notes)(?:\.(?:md|markdown|txt))?$/i;
const HEADING = /^(#{1,4})\s+(.*)$/;
const VERSION_HEADING = /^\[?(?:(?:version|release|versione)\s+)?(?:[@\w./-]+@)?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]*[0-9A-Za-z])?)(?![\w.])/i;
const MAX_FILE_BYTES = 512 * 1024, MAX_VERSIONS = 10, MAX_VERSION_CHARS = 1200, MAX_TOTAL_CHARS = 4000;

interface Section extends PluginNews { readonly level: number }

function readChangelog(root: string): string {
  let names: readonly string[] = [];
  try { names = readdirSync(root).filter(name => FILE_NAME.test(name)).sort(); } catch { return ""; }
  for (const name of names) {
    let fd: number | undefined;
    try {
      fd = openSync(join(root, name), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      if (!fstatSync(fd).isFile()) continue;
      const buffer = Buffer.alloc(MAX_FILE_BYTES);
      return buffer.subarray(0, readSync(fd, buffer, 0, MAX_FILE_BYTES, 0)).toString("utf8");
    } catch { } finally { if (fd !== undefined) closeSync(fd); }
  }
  return "";
}

function clean(text: string): string {
  return redactSecrets(sanitizeText(text)
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, "")
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/<\/?[a-z][^<>\n]{0,500}>/gi, "")
    .replace(/\p{Cf}/gu, ""))
    .replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}

function sections(changelog: string): readonly Section[] {
  let found: readonly Section[] = [], open: Section | undefined, fenced = false;
  const close = (): void => { if (open) found = [...found, open]; open = undefined; };
  for (const line of changelog.split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(line)) fenced = !fenced;
    const heading = fenced ? null : HEADING.exec(line), version = heading && VERSION_HEADING.exec(heading[2]!)?.[1];
    if (heading && version) { close(); open = { version, level: heading[1]!.length, text: "" }; continue; }
    if (heading && open && heading[1]!.length <= open.level) { close(); continue; }
    if (open) open = { ...open, text: `${open.text}${line}\n` };
  }
  close();
  return found;
}

const shorten = (text: string, limit: number): string => text.length <= limit ? text : text.slice(0, Math.max(0, limit - 1)).trimEnd() + "…";

function limited(news: readonly PluginNews[]): readonly PluginNews[] {
  let left = MAX_TOTAL_CHARS;
  return news.slice(0, MAX_VERSIONS).flatMap(({ version, text }) => {
    if (left <= 0) return [];
    const shown = shorten(text, Math.min(MAX_VERSION_CHARS, left));
    left -= shown.length;
    return [{ version, text: shown }];
  });
}

function select(root: string, wanted: (version: string) => boolean): readonly PluginNews[] {
  const chosen = sections(readChangelog(root)).filter(section => parseUpdateVersion(section.version) && wanted(section.version))
    .map(({ version, text }) => ({ version, text: clean(text) })).filter(section => section.text);
  return limited([...chosen].sort((a, b) => compareVersions(b.version, a.version)));
}

export function pluginNewsBetween(root: string, from: string, to: string): readonly PluginNews[] {
  const older = parseUpdateVersion(from), newer = parseUpdateVersion(to);
  if (!older || !newer || older.version === newer.version || compareVersions(to, from) < 0) return [];
  return select(root, version => version === newer.version || compareVersions(version, from) > 0
    && (compareVersions(version, to) < 0 || compareVersions(version, to) === 0 && !newer.prerelease));
}

export function pluginNewsOf(root: string, version: string): readonly PluginNews[] {
  const wanted = parseUpdateVersion(version)?.version;
  return wanted ? select(root, candidate => candidate === wanted) : [];
}
