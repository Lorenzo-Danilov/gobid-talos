import type { Harness } from "../core/bootstrap.js";
import { fusionAvailability, fusionDecisionEnv } from "../core/fusion.js";
import { isOpenAiDecisionModel, resolveJevTransport } from "../fusion/jev.js";
import { deleteCredential, saveCredential } from "../core/credentials.js";
import { saveGlobalSettings } from "../core/settings.js";
import { decisionModelOff, DEFAULT_USER_GUIDE, DIVE_DECISION_KEY_ENV, DIVE_DECISION_KEY_ID, parseUserGuide, SPEECH_PRESETS, userGuideFusion, userGuideSettings, type UserGuideConfig } from "../core/user-guide.js";
import { DiveSession, type DiveStatus } from "../voice/dive-session.js";
import { showDiveVoice } from "../tools/computer-overlay.js";
import { microphoneSpec } from "../voice/microphone.js";
import { DEDICATED_SPEECH_KEY_ENV, DEDICATED_SPEECH_KEY_ID, DEDICATED_SPEECH_URL_ENV, dedicatedSpeechKey, REALTIME_RATE, speechApiKey } from "../voice/transcriber.js";
import type { InputControl } from "./repl.js";
import type { TuiTheme } from "./branding.js";
import { selectOption, type SelectOption } from "./selector.js";
import { getLanguage, tr } from "./i18n.js";
import { microphoneLease } from "./dictation.js";

type Row = "listen" | "talk" | "mode" | "speech" | "key" | "language" | "decision" | "decisionKey" | "microphone" | "help";

export const DIVE_PANEL_TITLE = "Gobid Dive";
export const DIVE_TALK_KEY = "Ctrl+Space";
const LANGUAGES = ["", "it", "en", "es", "de", "fr", "pt"] as const;

export interface DivePanelOptions {
  readonly harness: Harness;
  readonly ctl: InputControl;
  readonly theme: TuiTheme;
  readonly signal: AbortSignal;
  readonly terminalColumns: () => number;
}

interface DiveControl {
  readonly panelOpen?: boolean;
  readonly waitingForUser?: boolean;
}

let active: { session: DiveSession; harness: Harness; ctl: InputControl } | undefined;

export function diveStatusLabel(status: DiveStatus): { readonly label: string | null; readonly state: "running" | "done" | "failed" } {
  switch (status.kind) {
    case "listening": return { label: status.pushToTalk
      ? tr("Gobid Dive pronto · {key} per parlare", "Gobid Dive ready · {key} to talk", { key: DIVE_TALK_KEY })
      : tr("Gobid Dive in ascolto · {device}", "Gobid Dive listening · {device}", { device: status.device }), state: "running" };
    case "talking": return { label: tr("Ti ascolto · {key} per inviare", "Listening to you · {key} to send", { key: DIVE_TALK_KEY }), state: "running" };
    case "partial": return { label: status.text ? tr("Voce: {text}", "Voice: {text}", { text: status.text }) : tr("Gobid Dive in ascolto", "Gobid Dive listening"), state: "running" };
    case "sent": return { label: tr("Voce inviata: {text}", "Voice sent: {text}", { text: status.text }), state: "running" };
    case "error": return { label: tr("Gobid Dive fermo: {message}", "Gobid Dive stopped: {message}", { message: status.message }), state: "failed" };
    case "stopped": return { label: tr("Gobid Dive in pausa", "Gobid Dive paused"), state: "done" };
  }
}

export function diveSubmitter(ctl: InputControl): (text: string) => boolean {
  return text => {
    const state = ctl as InputControl & DiveControl;
    if (state.panelOpen || state.waitingForUser) return false;
    return ctl.submitExternal?.(text) ?? false;
  };
}

function guideOf(harness: Harness): UserGuideConfig {
  return harness.config.userGuide ?? DEFAULT_USER_GUIDE;
}

function sessionFor(harness: Harness, ctl: InputControl): DiveSession {
  if (active && active.harness === harness && active.ctl === ctl) return active.session;
  active?.session.stop();
  const session = new DiveSession({
    guide: () => guideOf(harness),
    env: () => harness.env,
    language: () => getLanguage(),
    submit: diveSubmitter(ctl),
    lease: microphoneLease("dive"),
    status: status => {
      // While Dive listens, what Talos does on the desktop shows (cursor and keys) and what it hears is in the island at the top.
      showDiveVoice(status);
      const view = diveStatusLabel(status); ctl.setRoomStatus?.(view.label, view.state);
      ctl.setVoiceCapture?.(status.kind === "talking", DIVE_TALK_KEY);
    },
  });
  if (!active) process.once("exit", stopDive);
  active = { session, harness, ctl };
  return session;
}

export function stopDive(): void {
  active?.session.stop();
}

export async function toggleDiveTalk(harness: Harness, ctl: InputControl): Promise<void> {
  const guide = guideOf(harness);
  if (!guide.pushToTalk) {
    ctl.setRoomStatus?.(tr("Push to talk spento: attivalo in /dive", "Push to talk is off: turn it on in /dive"), "failed");
    return;
  }
  const session = active && active.harness === harness ? active.session : sessionFor(harness, ctl);
  if (!guide.enabled) persist(harness, ctl, { ...guide, enabled: true });
  await session.talk();
}

function persist(harness: Harness, ctl: InputControl, guide: UserGuideConfig): UserGuideConfig {
  const checked = parseUserGuide(userGuideSettings(guide)) ?? guide;
  saveGlobalSettings(harness.env, { userGuide: checked });
  harness.config = { ...harness.config, userGuide: checked };
  ctl.refresh?.();
  return checked;
}

function speechLabel(guide: UserGuideConfig): string {
  const preset = SPEECH_PRESETS.find(item => item.speech.provider === guide.speech.provider && item.speech.model === guide.speech.model && item.speech.baseUrl === guide.speech.baseUrl);
  return preset?.label ?? `${guide.speech.provider} · ${guide.speech.model}`;
}

function microphoneLabel(harness: Harness, guide: UserGuideConfig): string {
  if (guide.microphone) return guide.microphone;
  const spec = microphoneSpec({ rate: REALTIME_RATE, env: harness.env });
  return "error" in spec ? tr("Automatico · {error}", "Automatic · {error}", { error: spec.error }) : tr("Automatico · {device}", "Automatic · {device}", { device: spec.label });
}

function endpointHost(url: string): string {
  try { return new URL(url).host || url; } catch { return url; }
}

export function speechKeyRow(harness: Harness, guide: UserGuideConfig): { readonly detail: string; readonly tone?: "error" } {
  const env = harness.env;
  if (dedicatedSpeechKey(guide.speech, env)) return { detail: tr("Dedicata", "Dedicated") };
  const savedFor = env[DEDICATED_SPEECH_KEY_ENV]?.trim() ? env[DEDICATED_SPEECH_URL_ENV]?.trim() : "";
  const other = savedFor ? tr("Dedicata per {host} · qui non vale", "Dedicated for {host} · not valid here", { host: endpointHost(savedFor) }) : "";
  if (!guide.speech.apiKeyEnv) return { detail: other || tr("Non serve · server locale", "Not needed · local server") };
  if (speechApiKey(guide.speech, env)) return { detail: other || tr("Condivisa · {name}", "Shared · {name}", { name: guide.speech.apiKeyEnv }) };
  return { detail: other || tr("Mancante · Invio per impostarla", "Missing · Enter to set it"), tone: "error" };
}

interface DedicatedKeySpec {
  readonly id: string;
  readonly keyEnv: string;
  readonly urlEnv?: string;
  readonly baseUrl?: string;
  readonly title: string;
  readonly service: string;
  readonly hint: string;
  readonly scope: string;
  readonly fallback: string;
  readonly savedNotice: string;
}

export function diveFusionReady(harness: Harness, guide: UserGuideConfig): boolean {
  if (decisionModelOff(guide)) return false;
  return fusionAvailability(fusionDecisionEnv(userGuideFusion(harness.config.fusion, guide), harness.env)).ok;
}

export function decisionService(guide: UserGuideConfig): string {
  return isOpenAiDecisionModel(guide.decisionModel) ? "OpenAI" : "OpenRouter";
}

export function decisionKeyRow(harness: Harness, guide: UserGuideConfig): { readonly detail: string; readonly tone?: "error" } {
  if (decisionModelOff(guide)) return { detail: tr("Non serve · decision model spento", "Not needed · decision model off") };
  if (harness.env[DIVE_DECISION_KEY_ENV]?.trim()) return { detail: tr("Dedicata", "Dedicated") };
  const shared = { ...harness.env, TALOS_JEV_API_KEY: "", ...(guide.decisionModel ? { TALOS_JEV_MODEL: guide.decisionModel } : {}) };
  if (resolveJevTransport(shared)) return { detail: tr("Condivisa · {service} di /login", "Shared · {service} from /login", { service: decisionService(guide) }) };
  return { detail: tr("Nessuna · decide il modello principale", "None · the main model decides") };
}

export function diveRows(harness: Harness, session: DiveSession): SelectOption<Row>[] {
  const guide = guideOf(harness);
  const listening = session.state !== "idle";
  const missingKey = !!guide.speech.apiKeyEnv && !speechApiKey(guide.speech, harness.env);
  const service = decisionService(guide);
  const listen = tr("Ascolto", "Listening"), speech = tr("Trascrizione", "Transcription"), decisions = tr("Decisioni", "Decisions"),
    device = tr("Dispositivo", "Device"), help = tr("Aiuto", "Help");
  return [
    listening
      ? { key: "listen", group: listen, label: tr("[ Ferma l'ascolto ]", "[ Stop listening ]"), value: "listen", alwaysVisible: true, tone: "error",
        detail: tr("In ascolto da {device}", "Listening on {device}", { device: session.device || "…" }) }
      : { key: "listen", group: listen, label: tr("[ Avvia l'ascolto ]", "[ Start listening ]"), value: "listen", alwaysVisible: true, tone: "action",
        detail: missingKey ? tr("Manca la chiave di trascrizione · Invio per impostarla", "Transcription key missing · Enter to set it")
          : tr("Pronto · parla e Talos usa il computer per te", "Ready · speak and Talos uses the computer for you") },
    { key: "talk", group: listen, label: tr("Premi per parlare", "Press to talk"), value: "talk",
      detail: guide.pushToTalk ? tr("Attivo · {key} per parlare e per inviare", "On · {key} to talk and to send", { key: DIVE_TALK_KEY }) : tr("Spento · ascolto sempre aperto", "Off · always listening"),
      note: tr("Attivo: il microfono arriva alla trascrizione solo dopo {key}; ripremilo per inviare la frase. Spento: ogni pausa chiude una frase.",
        "On: the microphone reaches transcription only after {key}; press it again to send the sentence. Off: every pause ends a sentence.", { key: DIVE_TALK_KEY }) },
    { key: "mode", group: listen, label: tr("Modalità voce", "Voice mode"), value: "mode", detail: guide.enabled ? tr("Attiva", "On") : tr("Spenta", "Off"),
      note: tr("Attiva: i messaggi sono trattati come voce trascritta e Fusion sceglie i passi sul computer. Spenta: Talos lavora come sempre.",
        "On: messages are treated as transcribed speech and Fusion picks the steps on the computer. Off: Talos works as usual.") },
    { key: "speech", group: speech, label: tr("Servizio", "Service"), value: "speech", detail: speechLabel(guide),
      note: tr("Realtime scrive mentre parli; gli altri a ogni pausa. La chiave resta nell'ambiente o in /login.",
        "Realtime writes while you speak; the others at every pause. The key stays in the environment or /login.") },
    { key: "key", group: speech, label: tr("Chiave", "Key"), value: "key", ...speechKeyRow(harness, guide),
      note: tr("Una chiave usata solo per trasformare la voce in testo: i modelli di Talos continuano a usare le chiavi di /login.",
        "A key used only to turn speech into text: Talos models keep using the /login keys.") },
    { key: "language", group: speech, label: tr("Lingua", "Language"), value: "language", detail: guide.speech.language ?? tr("Come Talos · {language}", "Same as Talos · {language}", { language: getLanguage() }),
      note: tr("Indicare la lingua migliora precisione e velocità.", "Setting the language improves accuracy and speed.") },
    { key: "decision", group: decisions, label: tr("Modello", "Model"), value: "decision",
      detail: decisionModelOff(guide) ? tr("Nessuno · solo il modello principale", "None · main model only")
        : `${guide.decisionModel ?? tr("Jev predefinito", "Default Jev")} · ${service}`,
      note: tr("Formato provider/modello, come in Fusion: openai/gpt-6-luna usa OpenAI Decisions. Scrivi off per usare solo il modello principale, lascia vuoto per il Jev predefinito.",
        "provider/model format, as in Fusion: openai/gpt-6-luna uses OpenAI Decisions. Write off to use the main model only, leave empty for the default Jev.") },
    { key: "decisionKey", group: decisions, label: tr("Chiave", "Key"), value: "decisionKey", ...decisionKeyRow(harness, guide),
      note: tr("Una chiave {service} usata solo dal decision model mentre Gobid Dive è attivo: il resto di Talos continua a usare /login.",
        "A {service} key used only by the decision model while Gobid Dive is on: the rest of Talos keeps using /login.", { service }) },
    { key: "microphone", group: device, label: tr("Microfono", "Microphone"), value: "microphone", detail: microphoneLabel(harness, guide),
      note: tr("Comando che scrive PCM 16 bit mono su stdout; {rate} diventa la frequenza. Vuoto per il rilevamento automatico.",
        "Command writing 16-bit mono PCM to stdout; {rate} becomes the sample rate. Empty for automatic detection.", { rate: "{rate}" }) },
    { key: "help", group: help, label: tr("Come funziona", "How it works"), value: "help", alwaysVisible: true,
      detail: tr("Guida breve per iniziare a parlare con Talos", "A short guide to start talking to Talos") },
  ];
}

export async function applyDiveArgs(harness: Harness, ctl: InputControl, args: string): Promise<string | undefined> {
  const word = args.trim().toLowerCase();
  const session = sessionFor(harness, ctl);
  if (word === "on" || word === "start") {
    if (!guideOf(harness).enabled) persist(harness, ctl, { ...guideOf(harness), enabled: true });
    return await session.start() ?? "";
  }
  if (word === "stop") { session.stop(); return ""; }
  if (word === "off") { session.stop(); persist(harness, ctl, { ...guideOf(harness), enabled: false }); return ""; }
  return undefined;
}

export async function showDivePanel(opts: DivePanelOptions, choose = selectOption): Promise<void> {
  const { harness, ctl, signal } = opts;
  const session = sessionFor(harness, ctl);
  const common = { ctl, theme: opts.theme, signal, terminalColumns: opts.terminalColumns,
    mouse: true, wide: true, commandList: true, striped: true, coloredRows: true, fullHeight: true, labelRatio: .4 };
  let notice = "";
  const running = (): boolean => session.state !== "idle";
  const message = async (title: string, detail: string): Promise<void> => {
    await choose({ ...common, title, initialDetails: true, messageView: true, options: [{ label: "", detail, value: "close" }] });
  };
  const start = async (): Promise<string | undefined> => {
    let guide = guideOf(harness);
    if (!guide.enabled) guide = persist(harness, ctl, { ...guide, enabled: true });
    const error = await session.start();
    notice = error ? tr("Ascolto non avviato: {message}", "Listening not started: {message}", { message: error })
      : session.pushToTalk ? tr("Pronto. Premi {key} per parlare e di nuovo per inviare.", "Ready. Press {key} to talk and again to send.", { key: DIVE_TALK_KEY })
      : tr("In ascolto. Parla pure: ogni frase arriva a Talos.", "Listening. Go ahead: every sentence reaches Talos.");
    return error;
  };
  const pickSpeech = async (guide: UserGuideConfig): Promise<void> => {
    const picked = await choose({ ...common, title: tr("Gobid Dive · Trascrizione", "Gobid Dive · Transcription"),
      hint: tr("Realtime scrive mentre parli; gli altri a ogni pausa. La chiave resta nell'ambiente o in /login.",
        "Realtime writes while you speak; the others at every pause. The key stays in the environment or /login."),
      currentKey: SPEECH_PRESETS.find(item => item.label === speechLabel(guide))?.id,
      options: SPEECH_PRESETS.map(preset => ({ key: preset.id, label: preset.label, value: preset.id,
        detail: dedicatedSpeechKey(preset.speech, harness.env) ? tr("Chiave dedicata presente", "Dedicated key present")
          : !preset.speech.apiKeyEnv ? tr("Senza chiave · server locale", "No key · local server")
          : speechApiKey(preset.speech, harness.env) ? tr("Chiave {name} presente", "{name} key present", { name: preset.speech.apiKeyEnv })
          : tr("Manca {name}", "Missing {name}", { name: preset.speech.apiKeyEnv }),
        ...(preset.speech.apiKeyEnv && !speechApiKey(preset.speech, harness.env) ? { tone: "error" as const } : {}) })) });
    const preset = SPEECH_PRESETS.find(item => item.id === picked?.value);
    if (!preset) return;
    persist(harness, ctl, { ...guide, speech: { ...preset.speech, ...(guide.speech.language ? { language: guide.speech.language } : {}) } });
    notice = tr("Trascrizione: {model}", "Transcription: {model}", { model: preset.label });
  };
  const editDedicatedKey = async (spec: DedicatedKeySpec): Promise<void> => {
    const env = harness.env;
    const saved = !!env[spec.keyEnv]?.trim();
    const picked = await choose({ ...common, title: `${DIVE_PANEL_TITLE} · ${spec.title}`, hint: spec.hint,
      options: [
        { key: "set", label: saved ? tr("Sostituisci la chiave dedicata", "Replace the dedicated key") : tr("Imposta una chiave dedicata", "Set a dedicated key"),
          value: "set", detail: spec.scope },
        ...(saved ? [{ key: "remove", label: tr("Rimuovi la chiave dedicata", "Remove the dedicated key"), value: "remove",
          detail: spec.fallback, tone: "error" as const }] : []),
      ] });
    if (!picked || signal.aborted) return;
    if (picked.value === "remove") {
      if (!deleteCredential(env, spec.id)) { notice = tr("Chiave non rimossa: archivio delle credenziali non disponibile.", "Key not removed: credential storage unavailable."); return; }
      delete env[spec.keyEnv];
      if (spec.urlEnv) delete env[spec.urlEnv];
      notice = tr("Chiave dedicata rimossa.", "Dedicated key removed.");
      return;
    }
    const input = await ctl.promptInput(tr("Chiave API per {service}", "API key for {service}", { service: spec.service }), {
      panelTitle: `${DIVE_PANEL_TITLE} · ${spec.title}`, signal, secret: true, maxLength: 4096,
      placeholder: tr("La chiave resta nascosta", "The key stays hidden"), hint: spec.scope,
    });
    const key = input?.trim();
    if (!key || signal.aborted) return;
    if (!saveCredential(env, spec.id, { apiKey: key, ...(spec.baseUrl ? { baseUrl: spec.baseUrl } : {}) })) {
      notice = tr("Chiave non salvata: archivio delle credenziali non disponibile.", "Key not saved: credential storage unavailable.");
      return;
    }
    env[spec.keyEnv] = key;
    if (spec.urlEnv && spec.baseUrl) env[spec.urlEnv] = spec.baseUrl;
    notice = spec.savedNotice;
  };
  const editKey = (guide: UserGuideConfig): Promise<void> => editDedicatedKey({
    id: DEDICATED_SPEECH_KEY_ID, keyEnv: DEDICATED_SPEECH_KEY_ENV, urlEnv: DEDICATED_SPEECH_URL_ENV, baseUrl: guide.speech.baseUrl,
    title: tr("Chiave di trascrizione", "Transcription key"), service: speechLabel(guide),
    hint: tr("Una chiave usata solo per trasformare la voce in testo: i modelli di Talos continuano a usare le chiavi di /login.",
      "A key used only to turn speech into text: Talos models keep using the /login keys."),
    scope: tr("Vale per {service} ({host})", "Applies to {service} ({host})", { service: speechLabel(guide), host: endpointHost(guide.speech.baseUrl) }),
    fallback: guide.speech.apiKeyEnv ? tr("Si torna alla chiave condivisa {name}", "Falls back to the shared {name} key", { name: guide.speech.apiKeyEnv })
      : tr("Il server locale non riceve più la chiave", "The local server no longer receives the key"),
    savedNotice: tr("Chiave dedicata salvata: la usa solo la trascrizione.", "Dedicated key saved: only transcription uses it."),
  });
  const editDecisionKey = (guide: UserGuideConfig): Promise<void> => editDedicatedKey({
    id: DIVE_DECISION_KEY_ID, keyEnv: DIVE_DECISION_KEY_ENV,
    title: tr("Chiave del decision model", "Decision model key"), service: guide.decisionModel ?? tr("Jev predefinito", "Default Jev"),
    hint: tr("Una chiave {service} usata solo dal decision model mentre Gobid Dive è attivo: il resto di Talos continua a usare /login.",
      "A {service} key used only by the decision model while Gobid Dive is on: the rest of Talos keeps using /login.", { service: decisionService(guide) }),
    scope: tr("Vale solo per il decision model di Gobid Dive, su {service}", "Applies only to the Gobid Dive decision model, on {service}", { service: decisionService(guide) }),
    fallback: tr("Si torna alla chiave {service} di /login", "Falls back to the {service} key from /login", { service: decisionService(guide) }),
    savedNotice: tr("Chiave dedicata salvata: la usa solo il decision model.", "Dedicated key saved: only the decision model uses it."),
  });
  const pickLanguage = async (guide: UserGuideConfig): Promise<void> => {
    const picked = await choose({ ...common, title: tr("Gobid Dive · Lingua parlata", "Gobid Dive · Spoken language"),
      hint: tr("Indicare la lingua migliora precisione e velocità.", "Setting the language improves accuracy and speed."),
      currentKey: guide.speech.language ?? "auto",
      options: LANGUAGES.map(code => ({ key: code || "auto", label: code || tr("Come Talos", "Same as Talos"), value: code,
        detail: code ? "" : tr("La lingua dell'interfaccia di Talos: {language}", "Talos' interface language: {language}", { language: getLanguage() }) })) });
    if (!picked) return;
    const { language: _previous, ...speech } = guide.speech;
    persist(harness, ctl, { ...guide, speech: picked.value ? { ...speech, language: picked.value } : speech });
  };
  const editText = async (guide: UserGuideConfig, field: "decisionModel" | "microphone"): Promise<void> => {
    const decision = field === "decisionModel";
    const input = await ctl.promptInput(decision ? tr("Modello che decide", "Deciding model") : tr("Comando del microfono", "Microphone command"), {
      panelTitle: `${DIVE_PANEL_TITLE} · ${decision ? tr("Modello che decide", "Deciding model") : tr("Microfono", "Microphone")}`, signal,
      initialValue: guide[field] ?? "", maxLength: 400, placeholder: decision ? "typesafe/jev-1.13" : "arecord -q -t raw -f S16_LE -r {rate} -c 1",
      hint: decision ? tr("Formato provider/modello, come in Fusion: openai/gpt-6-luna usa OpenAI Decisions. Scrivi off per usare solo il modello principale, lascia vuoto per il Jev predefinito.", "provider/model format, as in Fusion: openai/gpt-6-luna uses OpenAI Decisions. Write off to use the main model only, leave empty for the default Jev.")
        : tr("Comando che scrive PCM 16 bit mono su stdout; {rate} diventa la frequenza. Vuoto per il rilevamento automatico.",
          "Command writing 16-bit mono PCM to stdout; {rate} becomes the sample rate. Empty for automatic detection.", { rate: "{rate}" }),
    });
    if (input === null || signal.aborted) return;
    const { [field]: _previous, ...rest } = guide;
    persist(harness, ctl, input.trim() ? { ...rest, [field]: input.trim() } : rest);
  };
  while (!signal.aborted) {
    const listening = running();
    const picked = await choose<Row>({ ...common, title: DIVE_PANEL_TITLE, initialKey: "listen", labelRatio: .3,
      searchPlaceholder: tr("Cerca un'impostazione", "Search settings"),
      hint: notice || (listening ? tr("In ascolto: parla e Talos esegue sul computer. Esc chiude, l'ascolto continua.", "Listening: speak and Talos acts on the computer. Esc closes, listening continues.")
        : tr("Guida Talos a voce mentre usa il tuo computer.", "Guide Talos by voice while it uses your computer.")),
      options: diveRows(harness, session) });
    if (!picked || signal.aborted) return;
    notice = "";
    const guide = guideOf(harness);
    const restart = listening && ["talk", "speech", "key", "language", "microphone"].includes(picked.value);
    try {
      switch (picked.value) {
        case "listen":
          if (listening) { session.stop(); notice = tr("Ascolto fermato.", "Listening stopped."); break; }
          if (guide.speech.apiKeyEnv && !speechApiKey(guide.speech, harness.env)) {
            await editKey(guide);
            if (!speechApiKey(guide.speech, harness.env)) break;
          }
          if (!await start()) return;
          break;
        case "mode":
          if (guide.enabled) { session.stop(); persist(harness, ctl, { ...guide, enabled: false }); notice = tr("Modalità voce spenta.", "Voice mode off."); }
          else { persist(harness, ctl, { ...guide, enabled: true }); notice = tr("Modalità voce attiva. Avvia l'ascolto per parlare.", "Voice mode on. Start listening to speak."); }
          break;
        case "talk":
          persist(harness, ctl, { ...guide, pushToTalk: !guide.pushToTalk });
          notice = guide.pushToTalk ? tr("Push to talk spento: ogni pausa chiude una frase.", "Push to talk off: every pause ends a sentence.")
            : tr("Push to talk attivo: premi {key} per parlare e di nuovo per inviare.", "Push to talk on: press {key} to talk and again to send.", { key: DIVE_TALK_KEY });
          break;
        case "speech": await pickSpeech(guide); break;
        case "key": await editKey(guide); break;
        case "decisionKey": await editDecisionKey(guide); break;
        case "language": await pickLanguage(guide); break;
        case "decision": await editText(guide, "decisionModel"); break;
        case "microphone": await editText(guide, "microphone"); break;
        case "help":
          await message(tr("Gobid Dive · Come funziona", "Gobid Dive · How it works"), tr(
            "1. Avvia l'ascolto e parla normalmente.\n2. Il modello di trascrizione trasforma la voce in testo mentre parli; ogni frase finita arriva a Talos.\n3. Fusion e il decision model scelgono il passo, Talos usa il computer con gli strumenti computer use.\n4. Se parli mentre lavora, la frase arriva come correzione.\n\nTalos chiede sempre prima di inviare, comprare, pubblicare o eliminare. Le password si usano solo dal Vault, mai a voce.",
            "1. Start listening and speak normally.\n2. The transcription model turns speech into text while you talk; every finished sentence reaches Talos.\n3. Fusion and the decision model pick the step, Talos uses the computer with the computer use tools.\n4. If you speak while it works, the sentence arrives as a correction.\n\nTalos always asks before sending, buying, publishing or deleting. Passwords come only from the Vault, never by voice."));
          break;
      }
      if (restart && running()) { session.stop(); await start(); }
    } catch (error) {
      notice = tr("Modifica non salvata: {message}", "Change not saved: {message}", { message: error instanceof Error ? error.message : String(error) });
    }
  }
}
