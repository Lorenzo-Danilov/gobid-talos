import { existsSync, realpathSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { isInside } from "../core/path-inside.js";
import { safeMode } from "../core/safe-mode.js";
import { escapeXml } from "../core/text.js";
import { folderSkillRoots, skillsInRoot } from "./skills.js";

const MAX_LISTED = 30;
const MAX_DESCRIPTION = 300;

export class FolderSkills {
  private readonly visited = new Set<string>();
  private readonly lines = new Map<string, string>();
  constructor(private readonly cwd: string, private readonly env: NodeJS.ProcessEnv) {}

  touch(path: string): void {
    if (this.env["TALOS_NO_SKILLS"] === "1" || safeMode(this.env)) return;
    for (let folder = dirname(resolve(this.cwd, path)); folder !== resolve(this.cwd) && isInside(resolve(this.cwd), folder) && !this.visited.has(folder); folder = dirname(folder)) {
      this.visited.add(folder);
      for (const root of folderSkillRoots(folder)) this.add(root, folder);
    }
  }

  active(): readonly string[] {
    if (!this.lines.size) return [];
    return [["<folder-skills>", "Skill delle sottocartelle in cui stai lavorando. Valgono per i file di quella cartella: per usarne una leggi il suo file con read_file.",
      ...[...this.lines.values()].slice(0, MAX_LISTED), "</folder-skills>"].join("\n")];
  }

  private add(root: string, folder: string): void {
    if (!existsSync(root) || !isInside(realpathSync(this.cwd), realpathSync(root))) return;
    for (const skill of skillsInRoot(root, "projectSettings")) {
      if (skill.disableModelInvocation || !isInside(realpathSync(this.cwd), realpathSync(skill.path))) continue;
      this.lines.set(`${folder}\n${skill.name}`, `  <skill name="${escapeXml(skill.name)}" folder="${escapeXml(relative(this.cwd, folder))}" file="${escapeXml(relative(this.cwd, skill.path))}">${escapeXml(skill.description.slice(0, MAX_DESCRIPTION))}</skill>`);
    }
  }
}
