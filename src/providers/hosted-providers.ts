import type { ProviderSpec } from "./catalog.js";

export const CLOUDFLARE_ID = "cloudflare-workers-ai";

export const HOSTED_PROVIDERS: readonly ProviderSpec[] = [
  { id: "moonshotai", label: "Kimi (Moonshot AI)", kind: "openai", envKey: "MOONSHOT_API_KEY", baseUrl: "https://api.moonshot.ai/v1",
    models: ["kimi-k3.1-pro", "kimi-k3.1-pro-highspeed", "kimi-k3"] },
  { id: "groq", label: "Groq", kind: "openai", envKey: "GROQ_API_KEY", baseUrl: "https://api.groq.com/openai/v1",
    models: ["openai/gpt-oss-120b", "openai/gpt-oss-20b"] },
  { id: "cerebras", label: "Cerebras", kind: "openai", envKey: "CEREBRAS_API_KEY", baseUrl: "https://api.cerebras.ai/v1",
    models: ["gpt-oss-120b", "qwen-3.8-27b"] },
  { id: "fireworks-ai", label: "Fireworks AI", kind: "openai", envKey: "FIREWORKS_API_KEY", baseUrl: "https://api.fireworks.ai/inference/v1",
    models: ["accounts/fireworks/models/kimi-k3", "accounts/fireworks/models/glm-5p3-flash"] },
  { id: "baseten", label: "Baseten", kind: "openai", envKey: "BASETEN_API_KEY", baseUrl: "https://inference.baseten.co/v1",
    models: ["moonshotai/Kimi-K3.1-Pro", "zai-org/GLM-5.4", "openai/gpt-oss-120b"] },
  { id: "vercel", label: "Vercel AI Gateway", kind: "openai", envKey: "AI_GATEWAY_API_KEY", baseUrl: "https://ai-gateway.vercel.sh/v1",
    models: ["anthropic/claude-opus-5"] },
  { id: "huggingface", label: "Hugging Face", kind: "openai", envKey: "HF_TOKEN", baseUrl: "https://router.huggingface.co/v1", sharedKey: true,
    models: ["deepseek-ai/DeepSeek-V4.1-Flash"] },
  { id: CLOUDFLARE_ID, label: "Cloudflare Workers AI", kind: "openai", envKey: "CLOUDFLARE_API_KEY", sharedKey: true,
    baseUrl: "https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/ai/v1",
    models: ["@cf/openai/gpt-oss-120b", "@cf/zai-org/glm-5.3", "@cf/google/gemma-4-26b-a4b-it"] },
];

export function filledBaseUrl(template: string, env: NodeJS.ProcessEnv): string {
  let complete = true;
  const url = template.replace(/\{([A-Z_]+)\}/g, (_match, name: string) => {
    const value = String(env[name] ?? "").trim();
    if (!/^[\w-]+$/.test(value)) complete = false;
    return value;
  });
  return complete ? url : "";
}
