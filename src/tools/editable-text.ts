import { isUtf8 } from "node:buffer";
import { readFile } from "node:fs/promises";

export async function readEditableText(path: string): Promise<string> {
  const bytes = await readFile(path);
  if (!isUtf8(bytes)) throw new Error("il file non e' in UTF-8: modificarlo cambierebbe anche i caratteri che non ho toccato. Il file e' rimasto com'era. Convertilo prima in UTF-8 (per esempio con iconv) oppure modificalo con un comando che conserva la sua codifica");
  return bytes.toString("utf8");
}
