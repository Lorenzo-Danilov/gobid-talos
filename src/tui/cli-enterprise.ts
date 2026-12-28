import { CliArgumentError } from "../core/cli-args.js";
import { enterpriseView } from "../core/enterprise-view.js";
import { IntegrationStore } from "../integrations/store.js";
import { untilStopped } from "./cli-lifetime.js";
import type { CliCommandContext } from "./cli-subcommands.js";

async function serve({ env, tr, write, warn }: CliCommandContext, withParent: boolean): Promise<number> {
  if (!env["TALOS_BACKEND_ADMIN_TOKEN"] && !env["TALOS_BACKEND_MANAGE_TOKEN"]) {
    warn(tr("Errore: imposta TALOS_BACKEND_ADMIN_TOKEN (solo lettura) o TALOS_BACKEND_MANAGE_TOKEN (gestione completa) con almeno 32 caratteri casuali", "Error: set TALOS_BACKEND_ADMIN_TOKEN (read only) or TALOS_BACKEND_MANAGE_TOKEN (full management) to at least 32 random characters"));
    return 2;
  }
  const { createAdminServer } = await import("../backend/admin-server.js");
  const admin = createAdminServer(env), { host, port } = await admin.listen();
  write(withParent ? JSON.stringify({ url: `http://${host}:${port}` }) : tr("Endpoint aziendali in ascolto su {address}", "Company endpoints listening on {address}", { address: `http://${host}:${port}/api/admin` }));
  await untilStopped(withParent);
  await admin.close();
  return 0;
}

export async function runEnterpriseCommand(argv: readonly string[], context: CliCommandContext): Promise<number> {
  const [action, ...rest] = argv, { env, tr, write } = context;
  if (action === undefined || ["help", "--help", "-h"].includes(action)) {
    write(tr("Uso: talos enterprise <show|serve>\nshow = regole aziendali, flussi e integrazioni in JSON.\nserve = apre gli endpoint per la tua applicazione amministrativa; per modificare serve TALOS_BACKEND_MANAGE_TOKEN.\nserve --with-parent = si chiude insieme al programma che lo ha avviato.",
      "Usage: talos enterprise <show|serve>\nshow = company rules, flows and integrations as JSON.\nserve = opens the endpoints for your admin application; changes need TALOS_BACKEND_MANAGE_TOKEN.\nserve --with-parent = closes together with the program that started it."));
    return 0;
  }
  if (!["show", "serve"].includes(action)) throw new CliArgumentError("comando sconosciuto: {name}. Scrivi talos {command} --help", "unknown command: {name}. Type talos {command} --help", { name: action, command: "enterprise" });
  const withParent = action === "serve" && rest.length === 1 && rest[0] === "--with-parent";
  if (rest.length && !withParent) throw new CliArgumentError("opzione sconosciuta: {name}", "unknown option: {name}", { name: rest[0]! });
  if (action === "serve") return serve(context, withParent);
  write(JSON.stringify({ ...enterpriseView(env), ...new IntegrationStore(env).catalog() }, null, 2));
  return 0;
}
