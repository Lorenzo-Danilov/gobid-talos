import { HOSTED_PROVIDERS } from "./hosted-providers.js";

export interface ProviderSpec {
  readonly id: string;
  readonly label: string;
  readonly kind: "anthropic" | "openai";
  readonly envKey: string;
  readonly baseUrl?: string;
  readonly baseUrlEnv?: string;
  readonly defaultBaseUrl?: string;
  readonly optionalEndpoint?: boolean;
  readonly sharedKey?: boolean;
  readonly models: readonly string[];
}

export const ANTHROPIC_MODELS = [
  "claude-opus-5-5",
  "claude-opus-5-6",
  "claude-fable-5-2",
  "claude-sonnet-5-5",
  "claude-sonnet-5-6",
  "claude-haiku-5-5",
  "claude-fable-5-1",
  "claude-fable-5",
  "claude-opus-5",
  "claude-sonnet-5",
  "claude-haiku-4-5-20251001",
  "claude-opus-4-8",
  "claude-sonnet-4-6",
] as const;

export const OPENAI_MODELS = [
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.6-luna",
  "gpt-4o",
  "gpt-4o-mini",
  "o3",
  "o4-mini",
] as const;

export const CHATGPT_MODELS = [
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.6-luna",
  "gpt-6-astra",
  "gpt-5-codex",
  "gpt-5",
  "gpt-5-mini",
  "o4-mini",
] as const;

export const PROVIDER_CATALOG: readonly ProviderSpec[] = [
  {
    id: "anthropic",
    label: "Anthropic",
    kind: "anthropic",
    envKey: "ANTHROPIC_API_KEY",
    models: ANTHROPIC_MODELS,
  },
  {
    id: "openai",
    label: "OpenAI",
    kind: "openai",
    envKey: "OPENAI_API_KEY",
    baseUrl: "https://api.openai.com/v1",
    models: OPENAI_MODELS,
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    kind: "openai",
    envKey: "OPENROUTER_API_KEY",
    baseUrl: "https://openrouter.ai/api/v1",
    models: [
      "openrouter/fusion",
      "anthropic/claude-sonnet-4-6",
      "openai/gpt-4o",
      "google/gemini-2.5-flash",
      "meta-llama/llama-3.3-70b-instruct",
    ],
  },
  {
    id: "mistral",
    label: "Mistral",
    kind: "openai",
    envKey: "MISTRAL_API_KEY",
    baseUrl: "https://api.mistral.ai/v1",
    models: ["mistral-large-latest", "mistral-small-latest"],
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    kind: "openai",
    envKey: "DEEPSEEK_API_KEY",
    baseUrl: "https://api.deepseek.com/v1",
    models: ["deepseek-chat", "deepseek-reasoner"],
  },
  {
    id: "xai",
    label: "Grok",
    kind: "openai",
    envKey: "XAI_API_KEY",
    baseUrl: "https://api.x.ai/v1",
    models: ["grok-4.5", "grok-4.20-reasoning", "grok-latest"],
  },
  {
    id: "together",
    label: "Together",
    kind: "openai",
    envKey: "TOGETHER_API_KEY",
    baseUrl: "https://api.together.xyz/v1",
    models: ["meta-llama/Llama-3.3-70B-Instruct-Turbo"],
  },
  {
    id: "minimax",
    label: "MiniMax",
    kind: "openai",
    envKey: "MINIMAX_API_KEY",
    baseUrl: "https://api.minimax.io/v1",
    models: ["MiniMax-M3"],
  },
  {
    id: "nvidia",
    label: "NVIDIA NIM",
    kind: "openai",
    envKey: "NVIDIA_API_KEY",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    models: ["meta/llama-3.3-70b-instruct", "deepseek-ai/deepseek-r1"],
  },
  {
    id: "antling",
    label: "Ant Ling",
    kind: "openai",
    envKey: "ANT_LING_API_KEY",
    baseUrl: "https://antchat.antgroup.com/v1",
    models: ["Ling-1.5", "Ring-1.5"],
  },
  {
    id: "google",
    label: "Google Gemini",
    kind: "openai",
    envKey: "GEMINI_API_KEY",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    models: ["gemini-2.5-pro", "gemini-2.5-flash"],
  },
  ...HOSTED_PROVIDERS,
  {
    id: "opensource",
    label: "Open source (OpenAI-compatible)",
    kind: "openai",
    envKey: "",
    baseUrlEnv: "OPEN_SOURCE_HOST",
    defaultBaseUrl: "",
    optionalEndpoint: true,
    models: [],
  },
  {
    id: "lmstudio",
    label: "LM Studio (locale)",
    kind: "openai",
    envKey: "",
    baseUrlEnv: "LMSTUDIO_HOST",
    defaultBaseUrl: "http://127.0.0.1:1234/v1",
    models: [],
  },
  {
    id: "ollama",
    label: "Ollama (locale)",
    kind: "openai",
    envKey: "",
    baseUrlEnv: "OLLAMA_HOST",
    defaultBaseUrl: "http://localhost:11434/v1",
    models: ["llama3.1", "qwen2.5-coder"],
  },
];

export const LOCAL_PROVIDER_IDS: ReadonlySet<string> = new Set(["ollama", "lmstudio"]);
