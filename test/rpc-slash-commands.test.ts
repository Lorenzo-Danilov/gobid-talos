import { describe, expect, test } from "bun:test";
import {
  isRpcCommand,
  listRpcCommands,
  parseSlashInput,
  prepareRpcCommand,
  RpcCommandError,
  type RpcCommandHost,
  type RpcCommandSources,
} from "../src/rpc/slash-commands.js";
import type { Skill } from "../src/skills/skills.js";

function skill(name: string, extra: Partial<Skill> = {}): Skill {
  return { name, description: `skill ${name}`, allowedTools: null, disableModelInvocation: false, body: `corpo ${name}`, path: `/s/${name}/SKILL.md`, ...extra };
}

function sources(overrides: Partial<RpcCommandSources> = {}) {
  const recorded: string[] = [];
  const commands = new Map<string, unknown>([
    ["deploy", { name: "deploy", description: "Pubblica", argumentHint: "<env>", run: async (args: string) => `pubblica ${args}` }],
    ["stato", { name: "stato", description: "Stato locale", mode: "local", sourcePlugin: "ops", run: async () => "tutto ok" }],
  ]);
  const host = {
    commands,
    publicApi: () => ({}),
    recordCommandOutput: (plugin: string, text: string) => { recorded.push(`${plugin}:${text}`); },
    emit: async () => [],
    hasHandlers: () => false,
  } as unknown as RpcCommandHost;
  const value: RpcCommandSources = {
    host,
    skillCommandsEnabled: true,
    sessionId: () => "s-1",
    skills: () => [skill("review", { argumentHint: "[file]" }), skill("nascosta", { userInvocable: false })],
    templates: () => [{ name: "spiega", description: "Spiega il codice", argumentHint: "<file>", body: "Spiega $ARGUMENTS", path: "/t/spiega.md" }],
    prompts: () => [{ server: "docs", name: "cerca", description: "Cerca nei documenti", arguments: [{ name: "query", required: true }] }],
    ...overrides,
  };
  return { value, recorded };
}

const signal = new AbortController().signal;

describe("parseSlashInput", () => {
  test("separa nome e argomenti", () => {
    expect(parseSlashInput("/compact  tieni i test ")).toEqual({ line: "/compact  tieni i test", command: "compact", args: "tieni i test" });
    expect(parseSlashInput("/skill:review src/a.ts")?.command).toBe("skill:review");
    expect(parseSlashInput("/docs:cerca parser")?.command).toBe("docs:cerca");
  });

  test("lascia passare percorsi e testo normale", () => {
    expect(parseSlashInput("/home/danilov/progetto")).toBeNull();
    expect(parseSlashInput("ciao /compact")).toBeNull();
    expect(parseSlashInput("/")).toBeNull();
  });
});

describe("listRpcCommands", () => {
  test("elenca builtin, skill, template, plugin e prompt MCP senza skill nascoste", () => {
    const list = listRpcCommands(sources().value);
    expect(list.map((entry) => `${entry.source}:${entry.name}`)).toEqual([
      "builtin:compact",
      "builtin:goal",
      "builtin:workflow",
      "builtin:model",
      "builtin:effort",
      "builtin:permissions",
      "builtin:limits",
      "skill:review",
      "template:spiega",
      "plugin:deploy",
      "plugin:stato",
      "mcp:docs:cerca",
    ]);
    expect(list.find((entry) => entry.name === "docs:cerca")?.hint).toBe("<query>");
  });

  test("senza comandi skill non elenca le skill", () => {
    const list = listRpcCommands(sources({ skillCommandsEnabled: false }).value);
    expect(list.some((entry) => entry.source === "skill")).toBe(false);
    expect(isRpcCommand(sources({ skillCommandsEnabled: false }).value, "review")).toBe(false);
  });
});

describe("prepareRpcCommand", () => {
  test("una skill diventa invocazione con origine utente", async () => {
    const prepared = await prepareRpcCommand(sources().value, parseSlashInput("/review src/a.ts")!, signal);
    expect(prepared.input).toContain("corpo review");
    expect(prepared.skill).toMatchObject({ args: "src/a.ts", origin: "user", originalPrompt: "/review src/a.ts" });
    expect(prepared.hookContext).toBeUndefined();
  });

  test("il template viene espanso con gli argomenti", async () => {
    const prepared = await prepareRpcCommand(sources().value, parseSlashInput("/spiega parser.ts")!, signal);
    expect(prepared.input).toContain("parser.ts");
    expect(prepared.hookContext).toBe("");
  });

  test("il comando di plugin diventa prompt, quello locale resta output", async () => {
    const { value, recorded } = sources();
    expect((await prepareRpcCommand(value, parseSlashInput("/deploy prod")!, signal)).input).toBe("pubblica prod");
    const local = await prepareRpcCommand(value, parseSlashInput("/stato")!, signal);
    expect(local).toEqual({ input: null, output: "tutto ok" });
    expect(recorded).toEqual(["ops:tutto ok"]);
  });

  test("il prompt MCP porta la richiesta al server", async () => {
    const prepared = await prepareRpcCommand(sources().value, parseSlashInput("/docs:cerca parser")!, signal);
    expect(prepared.mcpPrompt).toMatchObject({ server: "docs", name: "cerca" });
    expect(prepared.input).toBe("/docs:cerca parser");
  });

  test("comandi sconosciuti e skill nascoste danno errore", async () => {
    await expect(prepareRpcCommand(sources().value, parseSlashInput("/inesistente")!, signal)).rejects.toBeInstanceOf(RpcCommandError);
    await expect(prepareRpcCommand(sources().value, parseSlashInput("/skill:nascosta")!, signal)).rejects.toThrow("skill sconosciuta");
  });
});

describe("modalita' workflow", () => {
  const deploy = { name: "deploy", description: "Pubblica su dev", inputs: [{ name: "ramo" }], steps: [{ name: "build", run: "make" }, { name: "push", run: "make push" }], created_by: "user" as const, updated_at: "2026-12-21T08:00:00.000Z" };
  const pulizia = { name: "pulizia", description: "Svuota la cache", inputs: [{ name: "a" }, { name: "b", default: "x" }], steps: [{ name: "rm", run: "rm -rf cache" }], created_by: "model" as const, updated_at: "2026-12-21T08:00:00.000Z" };
  const run = { id: "r1", workflow: "deploy", session_id: "s-1", origin: "user" as const, pid: 1, started_at: "2026-12-21T09:00:00.000Z", state: "failed" as const,
    steps: [{ name: "build", command: "make", state: "succeeded" as const, output: "" }, { name: "push", command: "make push", state: "failed" as const, output: "denied" }] };
  const withWorkflows = () => sources({ workflows: () => ({ commands: [deploy, pulizia], scripts: [{ name: "revisione", description: "Rivede il diff" }], runs: (name?: string) => (!name || name === "deploy" ? [run] : []) }) }).value;

  test("annuncia /goal, /workflow e un comando per ogni workflow", () => {
    const names = listRpcCommands(withWorkflows()).map((entry) => entry.name);
    expect(names.slice(0, 10)).toEqual(["compact", "goal", "workflow", "model", "effort", "permissions", "limits", "workflow:deploy", "workflow:pulizia", "workflow:revisione"]);
    expect(listRpcCommands(withWorkflows()).find((entry) => entry.name === "workflow:pulizia")?.hint).toBe("a=… [b=…]");
    expect(isRpcCommand(withWorkflows(), "workflow:deploy")).toBe(true);
  });

  test("/workflow senza nome elenca i workflow con l'ultimo esito", async () => {
    const prepared = await prepareRpcCommand(withWorkflows(), parseSlashInput("/workflow")!, signal);
    expect(prepared.input).toBeNull();
    expect(prepared.output).toContain("/workflow:deploy ramo=…");
    expect(prepared.output).toContain("fallito: push");
    expect(prepared.output).toContain("/workflow:revisione [argomenti]");
  });

  test("/workflow:<nome> avvia il workflow con gli input e aspetta l'esito", async () => {
    const single = await prepareRpcCommand(withWorkflows(), parseSlashInput("/workflow:deploy dev")!, signal);
    expect(single.input).toContain("action=run name=\"deploy\" inputs={\"ramo\":\"dev\"} background=false");
    const pairs = await prepareRpcCommand(withWorkflows(), parseSlashInput("/workflow pulizia a=\"due parole\" b=y")!, signal);
    expect(pairs.input).toContain("inputs={\"a\":\"due parole\",\"b\":\"y\"}");
    const script = await prepareRpcCommand(withWorkflows(), parseSlashInput("/workflow:revisione src")!, signal);
    expect(script.input).toContain("name=\"revisione\" args=\"src\"");
  });

  test("/workflow runs mostra gli esiti passo per passo; errori chiari", async () => {
    expect((await prepareRpcCommand(withWorkflows(), parseSlashInput("/workflow runs deploy")!, signal)).output).toContain("push");
    await expect(prepareRpcCommand(withWorkflows(), parseSlashInput("/workflow:pulizia testo libero")!, signal)).rejects.toThrow("usa nome=valore");
    await expect(prepareRpcCommand(withWorkflows(), parseSlashInput("/workflow:boh")!, signal)).rejects.toThrow("workflow sconosciuto");
  });
});
