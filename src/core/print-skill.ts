const SKILL_REQUEST = /^\/skill:(\S*)/;

export function requestedSkill(prompt: string): string | undefined {
  return SKILL_REQUEST.exec(prompt)?.[1];
}

export function skillAvailable(name: string, harness: { readonly skills: readonly { readonly name: string }[]; readonly host: { readonly commands: { has(name: string): boolean } } }): boolean {
  return Boolean(name) && (harness.host.commands.has(`skill:${name}`) || harness.skills.some((skill) => skill.name === name));
}
