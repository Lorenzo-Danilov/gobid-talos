import { safeToolPath } from "../tools/builtin.js";
import type { ToolRegistry } from "../tools/registry.js";
import { speechTool, transcribeTool } from "./audio-tools.js";
import { mediaKey } from "./media-files.js";
import { videoTool } from "./video-tool.js";

export function registerMediaTools(tools: ToolRegistry, env: NodeJS.ProcessEnv): void {
  if (mediaKey(env, "openai")) tools.register(transcribeTool(safeToolPath), true);
  if (!mediaKey(env, "openrouter")) return;
  tools.register(speechTool(safeToolPath), true);
  tools.register(videoTool(safeToolPath), true);
}
