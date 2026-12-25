import { CliArgumentError } from "../core/cli-args.js";
import { SETTINGS_SCHEMAS, settingsSchemaText } from "../core/settings-schema.js";
import type { CliCommandContext } from "./cli-subcommands.js";

export async function runSchemaCommand(argv: readonly string[], { tr, write }: CliCommandContext): Promise<number> {
  const [name] = argv;
  if (name === undefined || ["help", "--help", "-h"].includes(name)) {
    write(tr("Uso: talos schema <{names}>\nMostra lo schema JSON di un file di impostazioni, che un editor usa per suggerire e controllare le voci.\nconfig = config.json, permissions = permissions.json, managed = regole aziendali.",
      "Usage: talos schema <{names}>\nShows the JSON schema of a settings file, which an editor uses to suggest and check entries.\nconfig = config.json, permissions = permissions.json, managed = company rules.", { names: SETTINGS_SCHEMAS.join("|") }));
    return 0;
  }
  const schema = SETTINGS_SCHEMAS.find(known => known === name);
  if (!schema) throw new CliArgumentError("comando sconosciuto: {name}. Scrivi talos {command} --help", "unknown command: {name}. Type talos {command} --help", { name, command: "schema" });
  if (argv.length > 1) throw new CliArgumentError("opzione sconosciuta: {name}", "unknown option: {name}", { name: argv[1]! });
  write(settingsSchemaText(schema));
  return 0;
}
