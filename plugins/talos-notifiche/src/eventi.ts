import { configTalos } from "./impostazioni.ts";
import { corto, mostraRiquadro, registra, titolo } from "./riquadro.ts";
import { tr } from "./lingua.ts";
import type { LifecycleEvent, TalosContext, ToolCallEvent } from "./talos-api.ts";

const testo = (v: unknown): string => (typeof v === "string" ? v : "");

export function modoPermessi(): string {
  return testo(configTalos().permMode);
}

export function suLifecycle(e: LifecycleEvent, ctx: TalosContext): undefined {
  try {
    const d = e.data ?? {};
    const sessionId = testo(d.session_id);
    if (e.event === "Stop") {
      registra("Stop", { session_id: sessionId, teammate: d.teammate_name });
      if (d.teammate_name) return undefined;
      mostraRiquadro({ titolo: titolo("fine"), corpo: corto(d.last_assistant_message) || tr("Il turno è completato.", "The turn is complete."), cwd: ctx.cwd, sessionId });
    } else if (e.event === "PermissionRequest") {
      const modo = modoPermessi();
      registra("Permesso", { session_id: sessionId, tool: d.toolName, modo });
      if (modo === "bypassPermissions") return undefined;
      mostraRiquadro({ titolo: titolo("conferma"), corpo: corto(`${testo(d.action)}: ${testo(d.detail)}`), cwd: ctx.cwd, sessionId });
    }
  } catch { }
  return undefined;
}

export function suToolCall(e: ToolCallEvent, ctx: TalosContext, sessionId = ""): undefined {
  try {
    if (e.toolName !== "ask_user") return undefined;
    const input = e.input && typeof e.input === "object" ? (e.input as Record<string, unknown>) : {};
    registra("Domanda", { session_id: sessionId });
    mostraRiquadro({ titolo: titolo("domanda"), corpo: corto(input.question), cwd: ctx.cwd, sessionId });
  } catch { }
  return undefined;
}
