import { discoverSkills, skillFromFile, skillsSystemBlock, type Skill } from "./skills.js";

export function workerSkillCatalog(initial: readonly Skill[], options: {
  cwd: string; env?: NodeJS.ProcessEnv; projectTrusted: boolean;
}): { reload(): void; current(): readonly Skill[] | undefined } {
  let current: readonly Skill[] | undefined;
  return {
    reload() {
      const inherited = initial.filter(skill => skill.source !== "remote").flatMap(skill => {
        const refreshed = skillFromFile(skill.path, skill.name, skill.description);
        return refreshed ? [{ ...refreshed, ...(skill.pluginContext ? { pluginContext: skill.pluginContext } : {}) }] : [];
      });
      const discovered = discoverSkills(options.cwd, { env: options.env, projectTrusted: options.projectTrusted,
        disabled: options.env?.["TALOS_NO_SKILLS"] === "1" });
      current = [...new Map([...inherited, ...discovered, ...inherited.filter(skill => skill.pluginContext)].map(skill => [skill.name, skill])).values()];
    },
    current: () => current,
  };
}

export function replaceSkillCatalog(system: string, skills: readonly Skill[]): string {
  const block = skillsSystemBlock(skills);
  const previous = /<available-skills>[\s\S]*?<\/available-skills>/;
  return previous.test(system) ? system.replace(previous, () => block) : system + (block ? "\n\n" + block : "");
}
