export type AssistantToolDefinition = {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
};

export type LLMCompletion =
  | { type: "tool_call"; name: string; input: unknown }
  | { type: "text"; text: string };

export interface LLMProvider {
  complete(params: {
    system: string;
    userMessage: string;
    tools: AssistantToolDefinition[];
    signal?: AbortSignal;
    conversationHistory?: Array<{ role: "user" | "assistant"; content: string }>;
  }): Promise<LLMCompletion>;
}
