import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { BUILTIN_AGENT_TYPES, loadAgentTypes, readAgentFiles } from "../core/agent-types.js";
import { homeDirFromEnv, talosConfigDir } from "../core/env-paths.js";
import { readTrustStore, savedDecision } from "../core/trust.js";
import { skillRoot } from "../skills/skill-create.js";
import { importSkills, skillImportSources } from "../skills/skill-import.js";
import { discoverSkills, folderSkillRoots, skillsInRoot, type Skill } from "../skills/skills.js";
import { EnterpriseError } from "./errors.js";
import { withoutSecrets } from "./hidden-values.js";
import { optionalText, requiredText, type OperationInput, type Operations } from "./operation.js";
import { placeOf, projectOf, projects } from "./projects.js";

type Origin = "builtin" | "plugin" | "user" | "project";
interface Part { readonly name: string; readonly description: string; readonly origin: Origin; readonly editable: boolean; readonly active: boolean; readonly project?: string; readonly folder?: string; readonly path?: string; readonly file?: string; readonly invalid?: boolean }
interface KnownFolder { readonly project: string; readonly folder: string; readonly active: boolean }

const PROJECT = "id da memory.projects, facoltativo: senza vale per tutti";
const homeOf = (env: NodeJS.ProcessEnv): string => homeDirFromEnv(env) || homedir();

function foldersOf(input: OperationInput, env: NodeJS.ProcessEnv): readonly KnownFolder[] {
  const trust = readTrustStore(env), home = homeOf(env), wanted = optionalText(input, "project") === undefined ? projects(env) : [projectOf(input, env)];
  return wanted.flatMap(({ id, folder }) => folder && folder !== home && existsSync(folder) ? [{ project: id, folder, active: savedDecision(trust, folder) === "trust" }] : []);
}

function agentsIn(root: string, origin: "user" | "project", editable: boolean, active = true, place: Partial<KnownFolder> = {}): readonly Part[] {
  const owner = place.project && place.folder ? { project: place.project, folder: place.folder } : {};
  return readAgentFiles(root, origin).map(({ file, type }) => ({ name: type?.name ?? file, description: type?.description ?? "", origin, editable, active: active && type !== null, file, path: join(root, file), ...(type ? {} : { invalid: true }), ...owner }));
}

function listAgents(input: OperationInput, env: NodeJS.ProcessEnv): unknown {
  const home = homeOf(env), plugins = loadAgentTypes(home, env, false).filter(({ name }) => name.includes(":"));
  const ready = (origin: Origin, types: readonly { readonly name: string; readonly description: string }[]): readonly Part[] => types.map(({ name, description }) => ({ name, description, origin, editable: false, active: true }));
  return withoutSecrets({ agents: [
    ...agentsIn(join(talosConfigDir(env), "agents"), "user", true),
    ...agentsIn(join(home, ".claude", "agents"), "user", false),
    ...foldersOf(input, env).flatMap(place => [...agentsIn(join(place.folder, ".talos", "agents"), "project", true, place.active, place), ...agentsIn(join(place.folder, ".claude", "agents"), "project", false, place.active, place)]),
    ...ready("plugin", plugins),
    ...ready("builtin", BUILTIN_AGENT_TYPES),
  ] });
}

const skillPart = ({ name, description, path }: Skill, root: string): Pick<Part, "name" | "description" | "path" | "editable"> => ({ name, description, path, editable: dirname(dirname(path)) === root });

function listSkills(input: OperationInput, env: NodeJS.ProcessEnv): unknown {
  const home = homeOf(env), folders = foldersOf(input, env), personal = discoverSkills(home, { env, projectTrusted: false });
  const own = folders.flatMap(({ project, folder, active }) => {
    const root = skillRoot("project", folder, folder), found = new Map(folderSkillRoots(folder).flatMap(path => skillsInRoot(path)).map(skill => [skill.name, skill]));
    return [...found.values()].map((skill): Part => ({ ...skillPart(skill, root), origin: "project", active, project, folder }));
  });
  const taken = new Set(personal.map(({ name }) => name)), offered = new Map<string, { readonly name: string; readonly description: string; readonly app: string }>();
  for (const { app, scope, root, skills } of skillImportSources(env, home)) {
    if (scope !== "user" || folderSkillRoots(home).includes(root)) continue;
    for (const { name, description } of skills) if (!taken.has(name) && !offered.has(name)) offered.set(name, { name, description, app });
  }
  return withoutSecrets({ skills: [...personal.map((skill): Part => ({ ...skillPart(skill, skillRoot("user", home, home)), origin: "user", active: true })), ...own], importable: [...offered.values()] });
}

function importSkill(input: OperationInput, env: NodeJS.ProcessEnv): unknown {
  const name = requiredText(input, "name"), app = requiredText(input, "app"), { folder } = placeOf({}, env);
  const skill = skillImportSources(env, folder).filter(source => source.scope === "user" && source.app === app).flatMap(({ skills }) => skills).find(item => item.name === name);
  if (!skill) throw new EnterpriseError(`skill sconosciuta in ${app}: ${name}`, "not_found");
  const { existing, failed } = importSkills([skill], "user", folder, env);
  if (existing.length) throw new EnterpriseError(`la skill ${name} esiste gia'`, "conflict");
  if (failed[0]) throw new EnterpriseError(failed[0].error);
  return { name };
}

export const partOperations: Operations = {
  "agents.list": { write: false, about: "Agenti integrati, personali, dei plugin e dei progetti", fields: { project: PROJECT }, run: listAgents },
  "skills.overview": { write: false, about: "Skill personali e dei progetti, e quelle di altre app che si possono importare", fields: { project: PROJECT }, run: listSkills },
  "skills.import": { write: true, about: "Copia fra le skill personali una skill di un'altra app", fields: { name: "nome", app: "app da skills.overview" }, run: importSkill },
};
