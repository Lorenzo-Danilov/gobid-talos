import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord } from "../core/values.js";

export interface Draft { readonly id: string; readonly at: number; readonly text: string; readonly images: Readonly<Record<string, string>> }

export const MAX_DRAFTS = 50, MAX_DRAFT_CHARS = 256_000;
const NAME = /^\d{13}-[0-9a-f]{8}$/;

const pathsOf = (value: unknown): Readonly<Record<string, string>> => isRecord(value) ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string")) : {};

export class DraftStash {
  constructor(private readonly base: string, private readonly now: () => number = Date.now) {}

  private folder(create = false): string | undefined {
    const folder = join(this.base, "drafts");
    if (create) mkdirSync(folder, { recursive: true, mode: 0o700 });
    return existsSync(folder) && lstatSync(folder).isDirectory() ? folder : undefined;
  }

  list(): readonly Draft[] {
    const folder = this.folder();
    if (!folder) return [];
    return readdirSync(folder).filter(file => file.endsWith(".json") && NAME.test(file.slice(0, -5))).toSorted().toReversed().slice(0, MAX_DRAFTS).flatMap(file => {
      const path = join(folder, file);
      try {
        if (!lstatSync(path).isFile() || statSync(path).size > MAX_DRAFT_CHARS * 6) return [];
        const saved: unknown = JSON.parse(readFileSync(path, "utf8"));
        return isRecord(saved) && typeof saved["text"] === "string" && saved["text"].trim() ? [{ id: file.slice(0, -5), at: Number(file.slice(0, 13)), text: saved["text"], images: pathsOf(saved["images"]) }] : [];
      } catch { return []; }
    });
  }

  save(text: string, images: Readonly<Record<string, string>> = {}): Draft | undefined {
    if (!text.trim() || text.length > MAX_DRAFT_CHARS) return undefined;
    const folder = this.folder(true);
    if (!folder || this.list().length >= MAX_DRAFTS) return undefined;
    const at = this.now(), id = String(at).padStart(13, "0") + "-" + randomUUID().slice(0, 8), file = join(folder, id + ".json");
    writeFileSync(file + ".tmp", JSON.stringify({ version: 1, text, images }) + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
    renameSync(file + ".tmp", file);
    return { id, at, text, images };
  }

  remove(id: string): void {
    const folder = this.folder();
    if (folder && NAME.test(id)) rmSync(join(folder, id + ".json"), { force: true });
  }
}
