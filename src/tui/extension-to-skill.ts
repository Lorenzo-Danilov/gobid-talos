import type { Harness } from "../core/bootstrap.js";
import { homeDirFromEnv } from "../core/env-paths.js";
import { errorText } from "../core/values.js";
import { convertExtension, planConversion } from "../skills/skill-convert.js";
import { skillRoot } from "../skills/skill-create.js";
import { tr } from "./i18n.js";

export async function extensionToSkill(harness: Pick<Harness, "host" | "tools" | "config" | "env">, id: string | undefined, description: string): Promise<{ readonly ok: boolean; readonly text: string }> {
  if (!id) return { ok: false, text: tr("Scrivi quale estensione: /extensions skill <nome> [descrizione]", "Write which extension: /extensions skill <name> [description]") };
  try {
    const plan = planConversion(harness.host, { id, description }, tool => harness.tools.get(tool)?.description ?? "");
    await convertExtension(harness.host, harness.tools, plan, skillRoot(plan.entry.scope ?? "project", harness.config.cwd, homeDirFromEnv(harness.env ?? process.env)));
    return { ok: true, text: tr("{id} ora fa parte della skill {name} e resta attiva", "{id} is now part of the skill {name} and stays active", { id: plan.entry.id, name: plan.name }) };
  } catch (error) { return { ok: false, text: errorText(error) }; }
}
