import { tr } from "./i18n.js";
import { readSeenVersion, selectReleaseNotes, writeSeenVersion, type ReleaseNote } from "../core/release-notes.js";
import { TALOS_RELEASES_URL } from "../core/update-check.js";

export interface ChangelogHost {
  readonly env: NodeJS.ProcessEnv;
  readonly currentVersion: string;
  readonly load: () => Promise<readonly ReleaseNote[] | null>;
  readonly write: (text: string) => void;
}

const MAX_BODY_LINES = 40;

export function changelogLines(notes: readonly ReleaseNote[], query: string): readonly string[] {
  const lines: string[] = [];
  for (const note of notes) {
    lines.push("", `## ${note.name}${note.publishedAt ? ` · ${note.publishedAt}` : ""}`);
    const body = note.body.split(/\r?\n/).map(line => line.trimEnd()).filter((line, index, all) => line || all[index - 1]);
    const shown = query ? body.filter(line => line.toLowerCase().includes(query.toLowerCase()) || /^#/.test(line)) : body;
    lines.push(...(shown.length ? shown : [tr("(nessuna descrizione)", "(no description)")]).slice(0, MAX_BODY_LINES));
    if (shown.length > MAX_BODY_LINES) lines.push(tr("… altre {count} righe", "… {count} more lines", { count: shown.length - MAX_BODY_LINES }));
  }
  return lines;
}

export async function runChangelogCommand(args: string, host: ChangelogHost): Promise<void> {
  const query = args.trim();
  const notes = await host.load();
  if (notes === null) { host.write(tr("Novita' non raggiungibili ora. Note di rilascio: {url}", "Release notes are unreachable right now. See {url}", { url: TALOS_RELEASES_URL }) + "\n"); return; }
  const seen = readSeenVersion(host.env), selected = selectReleaseNotes(notes, { currentVersion: host.currentVersion, seenVersion: seen, query });
  if (!selected.length) { host.write((query ? tr("Nessuna novita' contiene \"{query}\".", "No release notes mention \"{query}\".", { query }) : tr("Nessuna nota di rilascio per {version}.", "No release notes for {version}.", { version: host.currentVersion })) + "\n"); return; }
  const title = query ? tr("Novita' che contengono \"{query}\"", "Release notes mentioning \"{query}\"", { query })
    : seen ? tr("Novita' da {version}", "What's new since {version}", { version: seen }) : tr("Novita' di Talos {version}", "What's new in Talos {version}", { version: host.currentVersion });
  host.write([title, ...changelogLines(selected, query), "", TALOS_RELEASES_URL].join("\n") + "\n");
  if (!query) writeSeenVersion(host.env, host.currentVersion);
}
