import type { PluginNews } from "../plugins/plugin-changelog.js";
import { changelogLines } from "./changelog-command.js";
import { tr } from "./i18n.js";

export function pluginNewsLines(news: readonly PluginNews[]): readonly string[] {
  if (!news.length) return [tr("Gli autori del plugin non hanno descritto le modifiche.", "The plugin authors did not describe the changes.")];
  return [tr("Testo scritto dagli autori del plugin, non da Talos.", "Text written by the plugin authors, not by Talos."),
    ...changelogLines(news.map(({ version, text }) => ({ tag: version, version, name: version, body: text, publishedAt: "" })), "")];
}
