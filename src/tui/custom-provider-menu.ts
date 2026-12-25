import { stdout } from "node:process";
import { discoverProviderModels } from "../providers/custom-models.js";
import { fitLine } from "./terminal-text.js";
import type { Harness } from "../core/bootstrap.js";
import { loadCustomProviders, normalizeProviderEndpoint, saveCustomProvider } from "../core/custom-providers.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption } from "./selector.js";
import { tr } from "./i18n.js";
import { gatewayPreset, GATEWAY_PRESETS } from "../providers/gateway-presets.js";
import { promptGatewayHeaders } from "./gateway-headers.js";

export async function showCustomProviderMenu(opts: { harness: Harness; ctl: InputControl; theme: TuiTheme; terminalColumns(): number; discover?: typeof discoverProviderModels; initialLabel?: string }): Promise<boolean> {
  const { harness, ctl, theme, terminalColumns } = opts;
  const common = { ctl, theme, terminalColumns, commandList: true, wide: true, fullHeight: true };
  const show = (title: string, detail: string) => selectOption({ ...common, title, messageView: true, initialDetails: true,
    options: [{ label: "", detail, value: true }] });
  const panelTitle = tr("Collega servizio API o rete aziendale", "Connect API service or company network");
  let label = opts.initialLabel ?? "", baseUrl = "";
  let id = "";
  for (;;) {
    const name = await ctl.promptInput(tr("Nome del servizio (es. OpenRouter o rete aziendale)", "Service name (e.g. OpenRouter or company network)"), { panelTitle, initialValue: label, maxLength: 80,
      hint: tr("Scrivi uno di questi nomi per avere indirizzo e header già pronti: {names}", "Type one of these names to get the address and headers ready: {names}", { names: GATEWAY_PRESETS.map(preset => preset.label).join(", ") }) });
    if (name === null) return false;
    label = name.trim();
    id = "custom-" + label.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 51);
    if (label && /^custom-[a-z0-9][a-z0-9-]{0,50}$/.test(id) && !harness.providers.get(id) && !loadCustomProviders(harness.env).some(provider => provider.id === id)) break;
    await show(panelTitle, tr("Scegli un nome diverso, non vuoto, con almeno una lettera o un numero.", "Choose a different, non-empty name with at least one letter or number."));
  }
  const preset = gatewayPreset(label);
  for (;;) {
    const endpoint = await ctl.promptInput(tr("Endpoint del servizio o gateway aziendale (API compatibile OpenAI)", "Service endpoint or company gateway (OpenAI-compatible API)"),
      { panelTitle, initialValue: baseUrl || (/openrouter/i.test(label) ? "https://openrouter.ai/api/v1" : preset?.baseUrl ?? ""), maxLength: 2048 });
    if (endpoint === null) return false;
    baseUrl = endpoint.trim();
    try { baseUrl = normalizeProviderEndpoint(baseUrl); break; }
    catch { await show(panelTitle, tr("Endpoint non valido: usa un indirizzo HTTP/HTTPS senza query, password o frammenti.", "Invalid endpoint: use an HTTP/HTTPS address without query, password or fragment.")); }
  }
  const key = await ctl.promptInput(tr("API key (facoltativa per server locali senza autenticazione)", "API key (optional for local servers without authentication)"), { panelTitle, secret: true, maxLength: 4096,
    ...(preset?.keyHeader ? { hint: tr("Viene inviata nell'header {name}.", "It is sent in the {name} header.", { name: preset.keyHeader }) } : {}) });
  if (key === null) return false;
  const headers = await promptGatewayHeaders(ctl, preset, panelTitle);
  if (headers === null) return false;
  const auth = { ...(preset?.keyHeader ? { keyHeader: preset.keyHeader } : {}), ...(Object.keys(headers).length ? { headers } : {}) };
  const width = Math.max(1, terminalColumns() - 2), height = Math.max(1, (stdout.rows || 24) - 1);
  const loading = Array.from({ length: height }, () => "");
  loading[0] = " " + theme.bold(panelTitle);
  if (height > 1) loading[1] = " " + theme.dim("─".repeat(width));
  if (height > 3) loading[3] = " " + theme.dim(fitLine(tr("Verifico i modelli disponibili dal servizio…", "Checking the service's available models…"), width));
  ctl.pause(); ctl.setOverlay(loading);
  let discovered: readonly string[] = [];
  try { discovered = await (opts.discover ?? discoverProviderModels)(baseUrl, key, undefined, auth); }
  catch { }
  finally { ctl.setOverlay(null); ctl.resume(); }
  let modelInput = discovered.join(", ");
  let manual = discovered.length === 0;
  for (;;) {
    if (manual) {
      const text = await ctl.promptInput(tr("ID dei modelli, separati da virgole (es. my-model, vendor/model-name)", "Model IDs separated by commas (e.g. my-model, vendor/model-name)"), { panelTitle, initialValue: modelInput, maxLength: 8000 });
      if (text === null) return false;
      modelInput = text;
    }
    const models = [...new Set(modelInput.split(/[\n,]+/).map(model => model.trim()).filter(Boolean))];
    if (!models.length || models.length > 500 || models.some(model => model.length > 200 || /\s/.test(model))) {
      manual = true;
      await show(panelTitle, tr("Inserisci almeno un ID modello valido, senza spazi.", "Enter at least one valid model ID without spaces.")); continue;
    }
    const choice = await selectOption({ ...common, title: panelTitle,
      hint: `${label} · ${baseUrl}`,
      options: [
        { label: tr("Aggiungi provider", "Add provider"), detail: `${discovered.length && !manual ? tr("{count} modelli rilevati", "{count} models detected", { count: models.length }) : models.join(", ")} · ${key.trim() ? tr("API key impostata", "API key set") : tr("Senza API key", "No API key")}${Object.keys(headers).length ? ` · ${Object.keys(headers).join(", ")}` : ""}`, value: "save" },
        { label: tr("Modifica modelli", "Edit models"), detail: tr("Correggi gli ID prima di salvare", "Correct model IDs before saving"), value: "models" },
        { label: tr("Annulla", "Cancel"), detail: "", value: "cancel" },
      ] });
    if (!choice || choice.value === "cancel") return false;
    if (choice.value === "models") { manual = true; continue; }
    try { saveCustomProvider(harness.env, { id, label, baseUrl, apiKey: key.trim(), models, ...auth }, true); }
    catch (error) { await show(panelTitle, (error as Error).message); return false; }
    harness.reloadProviders();
    return true;
  }
}
