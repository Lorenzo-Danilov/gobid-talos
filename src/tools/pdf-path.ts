import { extname } from "node:path";

export const isPdfPath = (path: string): boolean => extname(path).toLowerCase() === ".pdf";
