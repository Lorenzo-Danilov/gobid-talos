import { esegui } from "./comando.ts";
import { tr } from "./lingua.ts";
import { suLifecycle, suToolCall } from "./eventi.ts";
import type { TalosApi } from "./talos-api.ts";

export default function talosNotifiche(api: TalosApi): void {
  let sessionId = "";
  api.on("lifecycle", (e, ctx) => {
    const id = e.data?.session_id;
    if (typeof id === "string" && id) sessionId = id;
    return suLifecycle(e, ctx);
  });
  api.on("tool_call", (e, ctx) => suToolCall(e, ctx, sessionId));
  api.registerCommand("notifiche", {
    mode: "local",
    description: tr("Notifiche desktop di Talos: menu, stato, prova, on/off, suono, durata, animazione", "Talos desktop notifications: menu, state, test, on/off, sound, duration, animation"),
    argumentHint: "[stato|prova|suoni|on|off|suono on|off|durata N|animazione X]",
    handler: async (args, ctx) => {
      const testo = await esegui(args, ctx, sessionId);
      if (!ctx.hasUI) return testo;
      ctx.ui.notify(testo, "info");
      return undefined;
    },
  });
}
