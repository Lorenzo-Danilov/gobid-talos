import { checkOutputSchema } from "../core/structured-output.js";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatterDocument } from "../core/frontmatter.js";
import { evalPath } from "./evals.js";
import type { JsonSchema } from "../mcp/protocol.js";
export interface EvalMock {
  readonly server: string; readonly name: string; readonly path: string;
  readonly fields: Record<string, unknown>; readonly body: string;
  readonly description: string; readonly schema: JsonSchema;
}
export function loadEvalMocks(roots: readonly string[]): EvalMock[] {
  const files = new Map<string, { root: string; path: string }>();
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const server of readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory()).slice(0, 50)) {
      if (!/^[\w.-]{1,100}$/.test(server.name)) throw new Error("Nome server mock non valido");
      const directory = evalPath(root, server.name);
      for (const file of readdirSync(directory).filter(name => name.endsWith(".md") || name === "_tools.json").slice(0, 100)) files.set(server.name + "/" + file, { root, path: evalPath(root, server.name + "/" + file) });
    }
  }
  const definitions = new Map<string, { description: string; schema: JsonSchema }>();
  const documents = new Map<string, ReturnType<typeof parseFrontmatterDocument> & { path: string }>();
  for (const [key, file] of files) {
    if (statSync(file.path).size > 256000) throw new Error("Mock oltre 256 KiB");
    const text = readFileSync(file.path, "utf8");
    if (key.endsWith("/_tools.json")) {
      const tools = (JSON.parse(text) as { tools?: unknown }).tools;
      if (!Array.isArray(tools) || tools.length > 100) throw new Error("_tools.json richiede una risposta tools/list");
      for (const tool of tools) {
        if (!tool || typeof tool !== "object" || !/^[\w.-]{1,100}$/.test(String(tool.name)) || !tool.inputSchema || typeof tool.inputSchema !== "object" || Array.isArray(tool.inputSchema)) throw new Error("Definizione tool mock non valida");
        checkOutputSchema(tool.inputSchema);
        const name = key.slice(0, key.indexOf("/")) + "/" + tool.name;
        if (definitions.has(name)) throw new Error("Definizione tool mock duplicata");
        definitions.set(name, { description: String(tool.description ?? "Eval mock"), schema: tool.inputSchema as JsonSchema });
      }
    } else documents.set(key, { ...parseFrontmatterDocument(text), path: file.path });
  }
  const entries = new Map<string, EvalMock>();
  const add = (server: string, name: string, doc: ReturnType<typeof documents.get>) => {
    if (!doc || !/^[\w.-]{1,100}$/.test(name)) throw new Error("Nome tool mock non valido");
    if (doc.fields["type"] !== undefined && !["fixed", "agent"].includes(String(doc.fields["type"]))) throw new Error("Tipo mock non valido");
    entries.set(server + "/" + name, { server, name, path: doc.path, fields: doc.fields, body: doc.body, ...definitions.get(server + "/" + name) ?? { description: "Eval mock", schema: { type: "object", additionalProperties: true } } });
  };
  for (const [key, doc] of documents) if (key.endsWith("/_server.md")) {
    const tools = doc.fields["tools"];
    if (doc.fields["type"] !== "agent" || !Array.isArray(tools) || !tools.length || tools.length > 100 || tools.some(name => typeof name !== "string") || doc.fields["expect"] !== undefined && tools.length !== 1) throw new Error("_server.md richiede type agent e tools; expect ammesso per un solo tool");
    const server = key.slice(0, key.indexOf("/")); for (const name of tools) add(server, name as string, doc);
  }
  for (const [key, doc] of documents) if (!key.slice(key.indexOf("/") + 1).startsWith("_")) add(key.slice(0, key.indexOf("/")), key.slice(key.indexOf("/") + 1, -3), doc);
  return [...entries.values()];
}
