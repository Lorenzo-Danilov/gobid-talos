import type { Tool } from "../core/types.js";
import { normalizePromptSuggestion } from "../core/prompt-suggestion.js";

export const suggestPromptTool: Tool = {
  name: "suggest_prompt",
  description: "Offer an optional next user prompt after finishing the current request. Display metadata rendered by the active client; never sends a message. One plain line, up to 320 characters, in the user's language and voice.",
  schema: { type: "object", properties: { prompt: { type: "string", maxLength: 320 } }, required: ["prompt"] },
  handler: async (input, ctx) => {
    const prompt = normalizePromptSuggestion(input["prompt"]);
    if (!prompt) return { isError: true, output: "Use a short plain-text prompt without commands, control characters or secrets." };
    if (!ctx.suggestPrompt || ctx.signal.aborted) return { output: "Prompt suggestions are unavailable in this context." };
    ctx.suggestPrompt(prompt);
    return { output: "Suggestion staged for the end of this turn. It will not be sent automatically." };
  },
};
