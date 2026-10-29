import type { AssistantToolDefinition, LLMProvider } from "./llm-provider.js";
import { parseStructuredResponse } from "./structured-response.js";

const ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
const MODEL = "claude-haiku-5-5";

export class AnthropicProvider implements LLMProvider {
  constructor(
    private readonly apiKey: string | undefined = undefined,
    private readonly request: typeof fetch = fetch,
  ) {}

  async complete(params: {
    system: string;
    userMessage: string;
    tools: AssistantToolDefinition[];
  }) {
    if (!this.apiKey) {
      throw new Error("ANTHROPIC_API_KEY is required to process assistant messages");
    }

    const response = await this.request(ANTHROPIC_MESSAGES_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
      },
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 512,
        system: params.system,
        messages: [{ role: "user", content: params.userMessage }],
        tools: params.tools,
      }),
    });

    if (!response.ok) {
      throw new Error(`Anthropic request failed with status ${response.status}`);
    }

    const result: unknown = await response.json();
    if (typeof result !== "object" || result === null || !("content" in result)) {
      throw new Error("Anthropic returned an invalid completion");
    }
    return parseStructuredResponse(result.content);
  }
}
