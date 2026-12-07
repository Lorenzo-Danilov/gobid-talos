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
