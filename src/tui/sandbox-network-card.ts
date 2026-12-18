import { tr } from "./i18n.js";
import { allowSandboxHostAlways, allowSandboxHostForSession, takeDeniedSandboxHosts } from "../core/sandbox-network-requests.js";

export type SandboxHostAsk = (question: string, options: readonly string[]) => Promise<string | null>;
export type SandboxHostChoice = "session" | "always" | "deny";

export function sandboxHostOptions(): readonly { readonly label: string; readonly choice: SandboxHostChoice }[] {
  return [
    { label: tr("Consenti per questa sessione", "Allow for this session"), choice: "session" },
    { label: tr("Consenti sempre", "Always allow"), choice: "always" },
    { label: tr("Non consentire", "Don't allow"), choice: "deny" },
  ];
}

export async function offerDeniedSandboxHosts(ask: SandboxHostAsk, env: NodeJS.ProcessEnv): Promise<readonly { readonly host: string; readonly choice: SandboxHostChoice }[]> {
  const outcomes: { host: string; choice: SandboxHostChoice }[] = [];
  for (const host of takeDeniedSandboxHosts()) {
    const options = sandboxHostOptions();
    const answer = await ask(tr("La sandbox ha bloccato la connessione a {host}. Consentirla?", "The sandbox blocked a connection to {host}. Allow it?", { host }), options.map(option => option.label));
    const choice = options.find(option => option.label === answer)?.choice ?? "deny";
    if (choice === "session") allowSandboxHostForSession(host);
    if (choice === "always") allowSandboxHostAlways(env, host);
    outcomes.push({ host, choice });
  }
  return outcomes;
}
