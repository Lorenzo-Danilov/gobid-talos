// UI prompt-driven dell'editor Vision.
//
// Guida l'utente attraverso i campi della Vision usando la superficie
// ExtensionUi dell'host (input/select/confirm/notify). Niente dipendenza
// diretta da asset-store: il caricamento passa per l'interfaccia AssetUploader,
// iniettabile, cosi' questo modulo resta compilabile e testabile da solo.

import type { ExtensionUi } from "../../../src/extensions/types.js";
import type { VisionDraft, VisionAssetRef } from "./types.js";
import {
  newVision,
  setTitle,
  setFinalGoal,
  setValue,
  addFeature,
  removeFeature,
  addAsset,
  removeAsset,
  validateVision,
  summarizeVision,
} from "./form.js";

// Astrazione del caricamento asset. asset-store fornira' l'implementazione
// reale; qui ne dipendiamo solo per interfaccia (vedi schema-adapter.ts).
export interface AssetUploader {
  // Carica l'asset dato il path/URI sorgente, ritorna il riferimento persistito.
  upload(source: string, taskId: string): Promise<VisionAssetRef>;
}

// Uploader di fallback: non persiste nulla, costruisce un ref dal solo path.
// Serve finche' asset-store non e' pronto, e per i test headless.
export const noopUploader: AssetUploader = {
  async upload(source: string): Promise<VisionAssetRef> {
    const name = source.split(/[\\/]/).pop() || source;
    const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
    const mime = guessMime(ext);
    return { id: `local-${Date.now().toString(36)}`, name, source, mime };
  },
};

function guessMime(ext: string): string | undefined {
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    svg: "image/svg+xml",
    pdf: "application/pdf",
    md: "text/markdown",
    txt: "text/plain",
    json: "application/json",
  };
  return map[ext];
}

export interface EditVisionOptions {
  readonly ui: ExtensionUi;
  readonly uploader?: AssetUploader;
  // Vision esistente da editare; se assente si parte da una nuova.
  readonly initial?: VisionDraft;
  readonly taskId?: string;
}

// Wizard completo: crea o edita una Vision. Ritorna il draft finale, oppure
// null se l'utente annulla.
export async function editVisionInteractive(opts: EditVisionOptions): Promise<VisionDraft | null> {
  const { ui, uploader = noopUploader } = opts;

  let v = opts.initial ?? newVision(opts.taskId ?? (await askTaskId(ui)) ?? "");
  if (!v.taskId) {
    ui.notify("Vision annullata: taskId mancante", "warn");
    return null;
  }

  // Campi testuali principali.
  const title = await ui.input("Titolo della Vision", { placeholder: v.title });
  if (title === null) return cancelled(ui);
  if (title.trim()) v = setTitle(v, title);

  const goal = await ui.input("Obiettivo finale (stato di arrivo desiderato)", {
    placeholder: v.finalGoal,
  });
  if (goal === null) return cancelled(ui);
  if (goal.trim()) v = setFinalGoal(v, goal);

  const value = await ui.input("Valore (perche' questo task conta)", { placeholder: v.value });
  if (value === null) return cancelled(ui);
  if (value.trim()) v = setValue(v, value);

  // Funzionalita': loop di aggiunta/rimozione.
  v = await editFeatures(ui, v);

  // Asset di esempio: loop di caricamento/rimozione.
  v = await editAssets(ui, uploader, v);

  // Riepilogo e validazione finale.
  const issues = validateVision(v);
  for (const line of summarizeVision(v)) ui.notify(line, "info");
  if (issues.length) {
    for (const it of issues) ui.notify(`! ${it.field}: ${it.message}`, "warn");
    const proceed = await ui.confirm(
      "Vision incompleta",
      "Ci sono campi mancanti o non validi. Salvare comunque come bozza?",
    );
    if (!proceed) return cancelled(ui);
  } else {
    const ok = await ui.confirm("Conferma Vision", "Salvare la Vision con questi valori?");
    if (!ok) return cancelled(ui);
  }

  return v;
}

async function askTaskId(ui: ExtensionUi): Promise<string | null> {
  const id = await ui.input("ID del task per questa Vision");
  return id?.trim() || null;
}

async function editFeatures(ui: ExtensionUi, start: VisionDraft): Promise<VisionDraft> {
  let v = start;
  for (;;) {
    const action = await ui.select<"add" | "remove" | "done">(
      `Funzionalita' (${v.features.length}). Cosa vuoi fare?`,
      [
        { label: "Aggiungi funzionalita'", value: "add" },
        ...(v.features.length
          ? [{ label: "Rimuovi funzionalita'", value: "remove" as const }]
          : []),
        { label: "Continua", value: "done" },
      ],
    );
    if (action === null || action === "done") break;
    if (action === "add") {
      const t = await ui.input("Titolo funzionalita'");
      if (t === null || !t.trim()) continue;
      const d = await ui.input("Descrizione (opzionale)");
      v = addFeature(v, { title: t, description: d ?? undefined });
    } else if (action === "remove") {
      const id = await ui.select<string>(
        "Quale rimuovere?",
        v.features.map((f) => ({ label: f.title, value: f.id })),
      );
      if (id) v = removeFeature(v, id);
    }
  }
  return v;
}

async function editAssets(
  ui: ExtensionUi,
  uploader: AssetUploader,
  start: VisionDraft,
): Promise<VisionDraft> {
  let v = start;
  for (;;) {
    const action = await ui.select<"add" | "remove" | "done">(
      `Asset di esempio (${v.assets.length}). Cosa vuoi fare?`,
      [
        { label: "Carica asset di esempio", value: "add" },
        ...(v.assets.length ? [{ label: "Rimuovi asset", value: "remove" as const }] : []),
        { label: "Continua", value: "done" },
      ],
    );
    if (action === null || action === "done") break;
    if (action === "add") {
      const src = await ui.input("Path/URI dell'asset di esempio");
      if (src === null || !src.trim()) continue;
      try {
        const ref = await uploader.upload(src.trim(), v.taskId);
        v = addAsset(v, ref);
        ui.notify(`Asset caricato: ${ref.name}`, "info");
      } catch (err) {
        ui.notify(`Caricamento fallito: ${(err as Error).message}`, "error");
      }
    } else if (action === "remove") {
      const id = await ui.select<string>(
        "Quale asset rimuovere?",
        v.assets.map((a) => ({ label: a.name, value: a.id })),
      );
      if (id) v = removeAsset(v, id);
    }
  }
  return v;
}

function cancelled(ui: ExtensionUi): null {
  ui.notify("Vision annullata", "warn");
  return null;
}
