import { UNKNOWN_FOLDER } from "../tools/removal-folder.js";
import { tr } from "./i18n.js";
import { plainText } from "./terminal-text.js";
import { showInvisibles } from "./visible-invisibles.js";

export function removalFolderText(folders: readonly string[] | undefined): string {
  if (!folders?.length) return "";
  const names = folders.map(folder => folder === UNKNOWN_FOLDER ? tr("cartella non riconoscibile dal comando", "folder not recognizable from the command") : plainText(showInvisibles(folder)));
  return tr("Elimina dentro: {folders}", "Deletes inside: {folders}", { folders: names.join(" · ") });
}
