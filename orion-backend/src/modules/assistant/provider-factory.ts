import { env } from "@/config/env.js";
import type { LLMProvider } from "./llm-provider.js";
import { OllamaProvider } from "./ollama-provider.js";

export function createLLMProvider(): LLMProvider {
  if (env.LLM_PROVIDER !== "ollama") {
    throw new Error(`Unsupported LLM_PROVIDER "${env.LLM_PROVIDER}"; only local Ollama is allowed`);
  }
  return new OllamaProvider();
}
