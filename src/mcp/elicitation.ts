import type { McpInteraction } from "./ssh-auth.js";
import { recordOrEmpty } from "../core/values.js";

export function validateElicitation(schema: Record<string, unknown>, content: unknown): boolean {
  if (!content || typeof content !== "object" || Array.isArray(content)) return false;
  const values = recordOrEmpty(content), properties = recordOrEmpty(schema["properties"]);
  if (Object.keys(properties).length > 50 || Object.keys(values).some(key => !Object.hasOwn(properties, key))) return false;
  if ((Array.isArray(schema["required"]) ? schema["required"] : []).some(key => !Object.hasOwn(values, String(key)))) return false;
  return Object.entries(values).every(([key, value]) => {
    const field = recordOrEmpty(properties[key]), type = field["type"];
    if (type === "string" && typeof value !== "string" || type === "boolean" && typeof value !== "boolean"
      || (type === "integer" || type === "number") && (typeof value !== "number" || !Number.isFinite(value) || type === "integer" && !Number.isInteger(value))) return false;
    if (!["string", "boolean", "number", "integer"].includes(String(type))) return false;
    if (Array.isArray(field["enum"]) && !field["enum"].includes(value)) return false;
    if (typeof value === "string" && (value.length > Math.min(16000, Number(field["maxLength"]) || 16000)
      || value.length < (Number(field["minLength"]) || 0))) return false;
    if (typeof value === "number" && (typeof field["minimum"] === "number" && value < field["minimum"]
      || typeof field["maximum"] === "number" && value > field["maximum"])) return false;
    return field["pattern"] === undefined;
  });
}

async function askElicitation(params: Record<string, unknown>, interaction: McpInteraction | undefined, signal: AbortSignal) {
  if (!interaction || signal.aborted) return { action: "cancel" };
  const message = String(params["message"] ?? "MCP input request").slice(0, 4000);
  if (params["mode"] === "url") {
    const url = new URL(String(params["url"]));
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return { action: "decline" };
    const reply = await interaction.prompt(`${message}\n${url.href}\nScrivi accept solo dopo aver completato la procedura; decline per rifiutare.`, false, signal);
    return { action: reply?.trim().toLowerCase() === "accept" ? "accept" : reply === null ? "cancel" : "decline" };
  }
  const schema = recordOrEmpty(params["requestedSchema"]);
  if (schema["type"] !== "object" || Object.keys(recordOrEmpty(schema["properties"])).length > 50) return { action: "decline" };
  const reply = await interaction.prompt(`${message}\nCompila un oggetto JSON conforme ai campi richiesti:\n${JSON.stringify(schema).slice(0, 16000)}`, false, signal);
  if (reply === null || signal.aborted) return { action: "cancel" };
  try {
    const content: unknown = JSON.parse(reply);
    return validateElicitation(schema, content) ? { action: "accept", content } : { action: "decline" };
  } catch { return { action: "decline" }; }
}


export async function answerElicitation(params: Record<string, unknown>, interaction: McpInteraction | undefined, signal: AbortSignal) {
  const data = { message: params["message"], mode: params["mode"] ?? "form", url: params["url"], elicitation_id: params["elicitationId"], requested_schema: params["requestedSchema"] };
  type Reply = { action: string; content?: unknown };
  const checked = (reply: Reply): Reply => {
    if (signal.aborted) return { action: "cancel" };
    if (reply.action === "decline") return { action: "decline" };
    if (reply.action === "cancel") return { action: "cancel", ...(reply.content !== undefined ? { content: reply.content } : {}) };
    if (reply.action !== "accept" || params["mode"] !== "url" && !validateElicitation(recordOrEmpty(params["requestedSchema"]), reply.content)) return { action: "decline" };
    if (params["mode"] === "url") {
      try { const url = new URL(String(params["url"])); if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return { action: "decline" }; }
      catch { return { action: "decline" }; }
    }
    return reply;
  };
  const apply = async (event: "Elicitation" | "ElicitationResult", extra: Record<string, unknown>): Promise<Reply | undefined> => {
    const outcomes = await interaction?.elicitationHook?.(event, { ...data, ...extra }, signal) ?? [];
    if (outcomes.some(outcome => outcome.block || outcome.elicitation?.action === "decline")) return { action: "decline" };
    const reply = outcomes.map(outcome => outcome.elicitation).findLast(value => value !== undefined);
    return reply ? checked(reply) : undefined;
  };
  if (signal.aborted) return { action: "cancel" };
  try {
    const intercepted = await apply("Elicitation", {});
    if (intercepted) return checked(intercepted);
    const reply = await askElicitation(params, interaction, signal);
    if (signal.aborted) return { action: "cancel" };
    return checked(await apply("ElicitationResult", reply) ?? reply);
  } catch { return { action: signal.aborted ? "cancel" : "decline" }; }
}
