import { COMPANY_KINDS } from "./managed-policy.js";
import { AUTOMATION_FLOW_FIELDS } from "./automation-flows.js";
import { CURSOR_SHAPES, TAB_PROGRESS } from "./ui-preferences.js";
import { EFFORT_LEVELS } from "../providers/model-effort.js";
import { NOTIFICATION_METHODS } from "../notifications/terminal.js";
import { PERMISSION_MODES } from "./permission-policy.js";
import { RESPONSE_STYLES } from "./response-style.js";

type Schema = Readonly<Record<string, unknown>>;
type Fields = Readonly<Record<string, Schema>>;

export const SETTINGS_SCHEMAS = ["config", "permissions", "managed"] as const;
export type SettingsSchemaName = typeof SETTINGS_SCHEMAS[number];

const DIALECT = "https://json-schema.org/draft/2020-12/schema";
const COLORS = ["blue", "cyan", "dim", "gray", "green", "magenta", "red", "white", "yellow"];

const text = (description: string, extra: Schema = {}): Schema => ({ type: "string", description, ...extra });
const flag = (description: string): Schema => ({ type: "boolean", description });
const choice = (description: string, values: readonly string[]): Schema => ({ type: "string", enum: [...values], description });
const count = (description: string): Schema => ({ type: "integer", minimum: 1, description });
const tokens = (description: string): Schema => ({ type: ["integer", "string"], description });
const texts = (description: string, extra: Schema = {}): Schema => ({ type: "array", items: { type: "string", minLength: 1 }, description, ...extra });
const group = (description: string, properties: Fields, extra: Schema = {}): Schema => ({ type: "object", description, properties, additionalProperties: false, ...extra });
const table = (description: string, value: Schema): Schema => ({ type: "object", description, additionalProperties: value });

const SCHEMA_REFERENCE: Fields = { $schema: text("Percorso di questo schema, usato solo dall'editor.") };

const rule: Schema = { type: "string", minLength: 1, maxLength: 1000 };
const ruleList = (description: string): Schema => ({ type: "array", maxItems: 256, items: rule, description });
const RULES: Fields = {
  allow: ruleList("Azioni permesse senza chiedere, per esempio Bash(git status)."),
  ask: ruleList("Azioni che chiedono sempre conferma."),
  deny: ruleList("Azioni sempre vietate, per esempio Read(./.env)."),
};

const PLUGIN_ORDER: Fields = {
  prependPlugins: texts("Plugin da caricare per primi.", { maxItems: 128 }),
  appendPlugins: texts("Plugin da caricare per ultimi.", { maxItems: 128 }),
  pluginConfigs: table("Opzioni dei plugin, per nome.", { type: "object", properties: { options: { type: "object" } } }),
};

const ui = group("Aspetto del terminale.", {
  banner: choice("Intestazione all'avvio.", ["gobidgroup-terminal", "minimal", "custom", "none"]),
  logoLines: texts("Righe del logo quando banner è custom."),
  title: text("Titolo mostrato all'avvio."),
  subtitle: text("Sottotitolo mostrato all'avvio."),
  prompt: text("Simbolo davanti a quello che scrivi."),
  accentColor: choice("Colore principale.", COLORS),
  mutedColor: choice("Colore dei testi secondari.", COLORS),
  showMeta: flag("Mostra modello e cartella all'avvio."),
  theme: text("Nome del tema."),
  pets: flag("Mostra l'animaletto."),
  verbosity: choice("Quanti dettagli mostrare.", ["low", "medium", "high"]),
  reducedMotion: choice("Riduce le animazioni.", ["system", "on", "off"]),
  screenReader: flag("Adatta l'interfaccia ai lettori di schermo."),
  maxWidth: { type: ["integer", "string"], description: "Larghezza massima della chat in colonne, almeno 40. auto: tutto lo schermo." },
  wheelSpeed: { type: "integer", minimum: 1, maximum: 20, description: "Righe per ogni scatto della rotella." },
  mouse: flag("Usa il mouse dentro Talos. Spento: resta al terminale."),
  cursorShape: choice("Forma del cursore.", CURSOR_SHAPES),
  timestamps: flag("Mostra gli orari dei messaggi."),
  recapMinutes: { type: "integer", minimum: 0, maximum: 240, description: "Minuti di assenza dopo i quali Talos riassume al rientro cosa ha finito; 0 lo spegne." },
  themeLight: text("Tema usato da auto quando il terminale è chiaro."),
  themeDark: text("Tema usato da auto quando il terminale è scuro."),
  tabProgress: choice("Avanzamento del lavoro nella scheda del terminale (OSC 9;4).", TAB_PROGRESS),
});

const compaction = group("Riassunto automatico delle chat lunghe.", {
  enabled: flag("Riassume da solo quando la chat diventa lunga."),
  reserveTokens: count("Token lasciati liberi per la risposta."),
  keepRecentTokens: count("Token recenti che restano per intero."),
  perRoom: flag("Riassume per argomento."),
  roomFanout: count("Argomenti riassunti insieme."),
  autoCompactTokens: tokens("Soglia in token, per esempio 300k. 0 o auto: la sceglie Talos."),
});

const fusion: Schema = { description: "Più modelli in una sola chat.", anyOf: [{ type: ["boolean", "null"] }, group("Impostazioni di Fusion.", {
  routes: { type: ["array", "string"], items: { type: "string" }, maxItems: 15, description: "Modelli da usare, come servizio/modello." },
  gate: choice("Quando intervenire.", ["guard", "auto"]),
  focus: flag("Concentra il lavoro un passo alla volta."),
  decisionModel: { type: ["string", "null"], description: "Modello che decide, come servizio/modello." },
  mainModel: text("Vecchia forma: usa routes."),
  workerModel: text("Vecchia forma: usa routes."),
})] };

const userGuide: Schema = { description: "Guida vocale e a schermo.", anyOf: [{ type: ["boolean", "null"] }, group("Impostazioni della guida.", {
  enabled: flag("Accende la guida."),
  speech: { description: "Servizio che trascrive la voce: un nome pronto o le singole voci.", anyOf: [{ type: ["string", "null"] }, group("Servizio vocale.", {
    preset: text("Servizio pronto da cui partire."),
    provider: text("Tipo di servizio."),
    model: text("Modello vocale."),
    baseUrl: text("Indirizzo del servizio."),
    apiKeyEnv: text("Nome della variabile d'ambiente con la chiave, mai la chiave."),
    language: text("Lingua parlata, per esempio it."),
  })] },
  decisionModel: text("Modello che decide, oppure off."),
  microphone: text("Microfono da usare."),
  pushToTalk: flag("Ascolta solo mentre tieni premuto il tasto."),
})] };

const autoReview = (where: string): Schema => group("Regole tue per chi valuta le azioni in modalità auto. Possono solo stringere. " + where, {
  block: texts("Azioni da rifiutare sempre, descritte a parole.", { maxItems: 50 }),
  ask: texts("Azioni per cui chiedere sempre conferma, descritte a parole.", { maxItems: 50 }),
  context: texts("Informazioni utili per giudicare. Non autorizzano nulla.", { maxItems: 50 }),
});

const CONFIG: Fields = {
  model: text("Modello predefinito, come servizio/modello."),
  agent: text("Agente principale di ogni nuova chat, fra i tuoi. Vale solo nel tuo file di impostazioni, non in quello del progetto."),
  effort: choice("Quanto ragiona il modello. Vuoto: lo sceglie il modello.", ["", ...EFFORT_LEVELS]),
  fast: flag("Usa la modalità veloce quando il modello la offre."),
  advisorModel: text("Secondo modello che dà consigli, oppure off."),
  fallbackModel: { type: ["string", "array"], items: { type: "string" }, description: "Modelli di riserva, fino a tre in ordine, come servizio/modello: li usa quando quello scelto è sovraccarico o la quota è finita." },
  titleModel: text("Modello che scrive i titoli delle chat, come servizio/modello. Vuoto: quello della chat."),
  hiddenModels: texts("Modelli e servizi da non mostrare negli elenchi, come servizio, servizio/modello o servizio/gpt-*. Restano utilizzabili."),
  maxTokens: count("Lunghezza massima di una risposta, in token."),
  contextWindow: tokens("Finestra di contesto, per esempio 500k."),
  compaction,
  autoCompact: flag("Vecchia forma: usa compaction.enabled."),
  fusion,
  "user-guide": userGuide,
  permMode: choice("Quando chiedere conferma.", PERMISSION_MODES),
  bypassLevel: choice("Protezioni che restano senza conferme.", ["safe", "risk"]),
  contextFiles: { type: ["array", "string"], items: { type: "string" }, description: "File di istruzioni del progetto da leggere all'avvio." },
  systemAppend: text("Istruzioni aggiunte a quelle di Talos."),
  responseStyle: choice("Come scrive il modello: normale, conciso, che spiega le scelte, didattico o formale. Vale solo nelle impostazioni personali.", RESPONSE_STYLES),
  responseLanguage: text("Lingua delle risposte, per esempio italiano. Vuota o auto: quella in cui scrivi. Vale solo nelle impostazioni personali."),
  sessionDir: text("Cartella delle chat salvate."),
  autoReview: autoReview("Vale solo nelle impostazioni personali."),
  remoteInstructions: texts("Indirizzi https di istruzioni da seguire in ogni progetto. Contano solo dopo che le approvi in /instructions. Vale solo nelle impostazioni personali.", { maxItems: 10 }),
  remoteSkills: texts("Indirizzi https di skill, un file SKILL.md ciascuno. Contano solo dopo che le approvi in /instructions. Vale solo nelle impostazioni personali.", { maxItems: 10 }),
  statusLine: { type: "array", items: { type: "string" }, description: "Voci della riga di stato." },
  vibeMode: text("Profilo di lavoro: classic o custom-<nome>."),
  vibeProfiles: table("Profili di lavoro creati da te.", { type: "object", properties: {
    id: { type: "string" }, label: { type: "string", maxLength: 80 }, summary: { type: "string", maxLength: 240 },
    instructions: { type: "string", maxLength: 6000 }, checks: { type: "string", maxLength: 2000 },
  }, required: ["label", "summary", "instructions", "checks"] }),
  ui,
  notifications: group("Notifiche del computer.", {
    enabled: flag("Mostra le notifiche."),
    sound: flag("Riproduce un suono."),
    style: choice("Aspetto delle notifiche.", ["talos", "system"]),
    method: choice("Come mostrarle: sul computer o tramite il terminale.", NOTIFICATION_METHODS),
  }),
  keepAwake: flag("Tiene sveglio il computer mentre Talos lavora."),
  sendKey: choice("Tasto che invia il messaggio. Con ctrl-enter, Invio va a capo.", ["enter", "ctrl-enter"]),
  vimKeys: flag("Usa i tasti di Vim."),
  cacheWarm: flag("Tiene calda la cache del modello durante gli strumenti lunghi. Ogni rinnovo costa."),
  formatters: table("Comandi che formattano un file dopo una modifica, per estensione: \"ts,tsx\": \"npx prettier --write\". Il percorso va in coda o al posto di {file}. Passano da permessi e sandbox.",
    { type: ["string", "array"], items: { type: "string" } }),
  commandMemoryMb: { type: "integer", minimum: 0, description: "Memoria massima di un comando avviato da Talos, in MB, almeno 128. 0: nessun tetto. Serve Linux con systemd." },
  cacheRestUsd: { type: "number", exclusiveMinimum: 0, description: "Tiene calda la cache di Claude anche mentre non scrivi, fino a questa spesa in dollari per ogni pausa. Assente: spento." },
  strictTools: flag("Chiede a OpenAI, Anthropic e Cerebras di rispettare alla lettera lo schema degli strumenti che lo permettono."),
  update: choice("Aggiornamenti di Talos.", ["disable", "notify", "auto"]),
  autoupdate: { type: ["boolean", "string"], description: "Vecchia forma: usa update." },
  ignoreUpdates: flag("Vecchia forma: usa update."),
  cleanupPeriodDays: { type: "number", minimum: 0, description: "Giorni dopo i quali le vecchie chat vengono eliminate." },
  providers: table("Accessi ai servizi. Si salvano con talos auth login o /login.", { type: "object", properties: {
    apiKey: text("Chiave del servizio. Non condividere questo file."), baseUrl: text("Indirizzo del servizio."),
  } }),
  apiKeyCommands: table("Comandi che stampano la chiave di un servizio, per nome del servizio. Vincono sulla chiave salvata.", group("Comando.", {
    command: texts("Programma e argomenti, senza shell. Il programma è un nome o un percorso assoluto.", { minItems: 1 }),
    ttlMinutes: { type: "number", minimum: 1, maximum: 1440, description: "Minuti dopo i quali la chiave si chiede di nuovo. Predefinito 60." },
  }, { required: ["command"] })),
  models: table("Impostazioni di un modello. La chiave è servizio/modello.", group("Voci del modello.", {
    contextWindow: tokens("Finestra di contesto, per esempio 256k."),
    maxOutput: tokens("Lunghezza massima di una risposta, in token."),
    price: group("Prezzi in dollari per milione di token, usati per spesa e tetti.", {
      input: { type: "number", minimum: 0, description: "Testo inviato." }, output: { type: "number", minimum: 0, description: "Testo ricevuto." },
      cacheRead: { type: "number", minimum: 0, description: "Lettura dalla cache." }, cacheWrite: { type: "number", minimum: 0, description: "Scrittura nella cache." },
    }),
    temperature: { type: "number", minimum: 0, description: "Temperatura. Solo servizi compatibili con OpenAI." },
    efforts: { type: "array", items: { type: "string", enum: [...EFFORT_LEVELS] }, description: "Livelli di ragionamento accettati. Vuoto: nessuno." },
    params: { type: "object", description: "Altri campi da mandare così come sono. Solo servizi compatibili con OpenAI." },
    alias: text("Nome breve, per esempio veloce: poi basta /model veloce."),
    sendAs: text("Nome da mandare al servizio, se diverso: distribuzione, ARN o nome interno."),
  })),
  openrouter: group("Come OpenRouter sceglie chi risponde.", {
    order: texts("Fornitori da provare per primi, in ordine."),
    only: texts("Unici fornitori ammessi."),
    ignore: texts("Fornitori da non usare mai."),
    sort: choice("Cosa preferire: prezzo, velocità o attesa.", ["price", "throughput", "latency"]),
    maxPrice: group("Prezzo massimo, in dollari per milione di token.", {
      input: { type: "number", minimum: 0, description: "Testo inviato." }, output: { type: "number", minimum: 0, description: "Testo ricevuto." },
    }),
    allowFallbacks: flag("Se è false usa solo i fornitori scelti e, se non rispondono, si ferma."),
    requireParameters: flag("Usa solo fornitori che accettano tutti i parametri della richiesta."),
    dataCollection: choice("Con deny esclude chi può conservare i dati o usarli per addestrare.", ["allow", "deny"]),
    zeroDataRetention: flag("Usa solo fornitori che non conservano nulla."),
  }),
  customProviders: table("Servizi aggiunti da te, compatibili con OpenAI.", { type: "object", properties: {
    id: { type: "string" }, label: { type: "string", maxLength: 80 }, baseUrl: { type: "string" }, apiKey: { type: "string" },
    models: { type: "array", minItems: 1, maxItems: 500, items: { type: "string", maxLength: 200 } },
    keyHeader: { type: "string" }, headers: { type: "object", additionalProperties: { type: "string" } },
  }, required: ["label", "baseUrl", "apiKey", "models"] }),
  ...PLUGIN_ORDER,
};

const managedList = (description: string): Schema => texts(description, { maxItems: 256 });

const mcpRuleList = (description: string): Schema => ({ type: "array", maxItems: 256, description, items: { anyOf: [{ type: "string", minLength: 1 },
    { type: "object", properties: { name: text("Nome del server.", { minLength: 1 }), url: text("Indirizzo del server.", { minLength: 1 }), command: managedList("Programma e argomenti esatti.") },
      anyOf: [{ required: ["name"] }, { required: ["url"] }, { required: ["command"] }], additionalProperties: false }] } });

const COMPANY: Fields = {
  autoReview: autoReview("Si sommano a quelle dell'utente."),
  remoteInstructions: managedList("Indirizzi https di istruzioni aziendali, al massimo 10. L'utente le vede e le approva in /instructions."),
  remoteSkills: managedList("Indirizzi https di skill aziendali, al massimo 10. L'utente le vede e le approva in /instructions."),
  permissionModes: { type: "array", maxItems: 256, items: { type: "string", enum: [...PERMISSION_MODES] }, description: "Modalità permesse. normal e plan lo sono sempre." },
  defaultPermissionMode: choice("Modalità con cui si apre Talos se l'utente non ne ha scelta una. Non supera permissionModes.", PERMISSION_MODES),
  allowedProviders: managedList("Servizi di modelli permessi, come anthropic. Si somma ad allowedModels. * vale per qualsiasi testo."),
  allowedModels: managedList("Modelli permessi, come servizio/modello. * vale per qualsiasi testo."),
  deniedModels: managedList("Modelli vietati, come servizio/modello. Vince su allowedModels."),
  maxEffort: choice("Ragionamento massimo che si può chiedere ai modelli.", EFFORT_LEVELS),
  allowedMarketplaces: managedList("Da dove si possono installare plugin: proprietario/repository, indirizzo https o cartella. * vale per qualsiasi testo."),
  minimumVersion: text("Versione minima di Talos, come 1.2.3.", { minLength: 1 }),
  maximumVersion: text("Versione massima di Talos, come 1.2.3. Gli aggiornamenti successivi non vengono proposti.", { minLength: 1 }),
  allowedMcpServers: mcpRuleList("Server MCP permessi."),
  deniedMcpServers: mcpRuleList("Server MCP vietati. Vince su allowedMcpServers."),
  mcpServers: { type: "object", description: "Server MCP forniti a tutti, scritti come in mcp.json.", additionalProperties: { type: "object" } },
  deniedMarketplaces: managedList("Da dove non si possono installare né usare plugin. Vince su allowedMarketplaces."),
  pluginFolders: managedList("Cartelle assolute di plugin attivi per tutti."),
  companyOnly: { type: "array", maxItems: 256, items: { type: "string", enum: [...COMPANY_KINDS] }, description: "Di questi tipi valgono solo quelli forniti dall'azienda." },
  instructions: text("Istruzioni aziendali, sempre valide senza approvazione. Al massimo 20000 caratteri.", { minLength: 1 }),
  defaultModel: text("Modello iniziale, come servizio/modello, se l'utente non ne ha scelto uno.", { minLength: 1 }),
  allowedHookDomains: managedList("Siti a cui gli hook http possono scrivere. *.esempio.it vale per i sottodomini."),
  disableBackgroundAgents: flag("Gli agenti non restano in background: Talos aspetta che finiscano."),
  disableSessionPlugins: flag("Vieta --plugin-dir e --plugin-url."),
  permissions: group("Regole sempre valide.", RULES),
  ...RULES,
  allowManagedPermissionRulesOnly: flag("Valgono solo le regole di questo file."),
  hooks: { type: "object", description: "Hook sempre attivi, per evento." },
  allowManagedHooksOnly: flag("Funzionano solo gli hook di questo file."),
  sandbox: group("Isolamento dei comandi.", {
    enabled: flag("Sempre accesa: nessun comando può uscirne."),
    network: flag("false: niente rete."),
    protectCredentials: flag("Nasconde le credenziali ai comandi."),
    allowedDomains: managedList("Siti raggiungibili."),
    deniedDomains: managedList("Siti vietati, sottodomini compresi. Vincono su allowedDomains."),
    allowedPorts: { type: "array", minItems: 1, maxItems: 100, items: { type: "integer", minimum: 1, maximum: 65535 }, description: "Porte raggiungibili, insieme ad allowedDomains." },
    allowPrivateNetwork: flag("Permette la rete interna, insieme ad allowedDomains."),
    denyReadPaths: managedList("Percorsi che i comandi non possono leggere."),
  }),
  limits: group("Tetti per ogni richiesta.", {
    turns: { type: "number", exclusiveMinimum: 0, description: "Turni massimi." },
    tokens: { type: "number", exclusiveMinimum: 0, description: "Token massimi." },
    costUsd: { type: "number", exclusiveMinimum: 0, description: "Spesa massima in dollari." },
  }),
  network: group("Certificati della rete aziendale.", {
    caFile: text("File dei certificati aziendali.", { minLength: 1 }),
    systemCa: flag("Usa i certificati del sistema."),
    clientCert: text("Certificato di questo computer.", { minLength: 1 }),
    clientKey: text("File della chiave del certificato.", { minLength: 1 }),
    clientCertHosts: managedList("Siti a cui presentare il certificato."),
  }),
  telemetryEndpoint: text("Indirizzo a cui inviare le tracce OpenTelemetry.", { minLength: 1 }),
  ...PLUGIN_ORDER,
  allowManagedModsOnly: flag("Funzionano solo i mod dei plugin in prependPlugins o appendPlugins. Skill, comandi, agenti, hook e server MCP degli altri plugin restano attivi."),
};

const MANAGED: Fields = {
  ...COMPANY,
  automationFlows: table("Regole in più per le applicazioni che usano Talos, per nome del flusso. Possono solo stringere quelle generali.", group("Regole di un flusso di automazione.", {
    description: text("A cosa serve il flusso."),
    ...Object.fromEntries(AUTOMATION_FLOW_FIELDS.map(field => [field, COMPANY[field]!])),
  })),
};

const document = (title: string, properties: Fields, additionalProperties: boolean): Schema =>
  ({ $schema: DIALECT, title, type: "object", properties: { ...SCHEMA_REFERENCE, ...properties }, additionalProperties });

const SCHEMAS: Readonly<Record<SettingsSchemaName, Schema>> = {
  config: document("Impostazioni di Talos (config.json)", CONFIG, true),
  permissions: document("Regole dei permessi di Talos (permissions.json)", { ...RULES, permissions: group("Forma annidata delle stesse regole.", RULES) }, true),
  managed: document("Regole aziendali di Talos (managed.json)", MANAGED, false),
};

export function settingsSchema(name: SettingsSchemaName): Schema { return SCHEMAS[name]; }
export function settingsSchemaText(name: SettingsSchemaName): string { return JSON.stringify(SCHEMAS[name], null, 2); }
