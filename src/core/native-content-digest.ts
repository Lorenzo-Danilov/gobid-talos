import { sha256Hex } from "./sha256.js";
export const nativeContentDigest=(content: unknown):string=>sha256Hex(JSON.stringify(content));
