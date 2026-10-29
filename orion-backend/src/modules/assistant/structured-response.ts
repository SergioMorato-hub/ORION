import { z } from "zod/v4";
import type { LLMCompletion } from "./llm-provider.js";

const textBlockSchema = z.object({
  type: z.literal("text"),
  text: z.string(),
});

const toolUseBlockSchema = z.object({
  type: z.literal("tool_use"),
  name: z.string().min(1),
  input: z.unknown(),
});

const contentBlockSchema = z.discriminatedUnion("type", [textBlockSchema, toolUseBlockSchema]);

export function parseStructuredResponse(content: unknown) {
  const blocks = z.array(contentBlockSchema).parse(content);
  const toolCalls = blocks.filter((block) => block.type === "tool_use");
  if (toolCalls.length > 1) {
    return {
      type: "tool_call" as const,
      name: "execute_plan",
      input: { steps: toolCalls.map(({ name, input }) => ({ name, input })) },
    };
  }
  const toolCall = toolCalls[0];
  if (toolCall) {
    return { type: "tool_call" as const, name: toolCall.name, input: toolCall.input };
  }

  const text = blocks
    .filter((block): block is z.infer<typeof textBlockSchema> => block.type === "text")
    .map((block) => block.text.trim())
    .filter(Boolean)
    .join("\n");
  if (!text) {
    throw new Error("Assistant provider returned neither a tool call nor text");
  }
  return { type: "text" as const, text };
}

const ollamaMessageSchema = z.object({
  content: z.string().optional(),
  tool_calls: z.array(z.object({
    function: z.object({
      name: z.string().min(1),
      arguments: z.unknown(),
    }),
  })).optional(),
}).passthrough();

const ollamaResponseSchema = z.object({ message: ollamaMessageSchema }).passthrough();

export function parseOllamaStructuredResponse(response: unknown): LLMCompletion {
  const parsed = ollamaResponseSchema.safeParse(response);
  if (!parsed.success) {
    throw new Error("Ollama returned an invalid completion");
  }

  const { tool_calls: toolCalls, content } = parsed.data.message;
  if (Array.isArray(toolCalls) && toolCalls.length > 0) {
    if (toolCalls.length > 1) {
      return {
        type: "tool_call",
        name: "execute_plan",
        input: {
          steps: toolCalls.map((call) => ({
            name: call.function.name,
            input: call.function.arguments,
          })),
        },
      };
    }
    const call = toolCalls[0]!;
    return {
      type: "tool_call",
      name: call.function.name,
      input: call.function.arguments,
    };
  }

  const text = content?.trim();
  if (!text) {
    throw new Error("Ollama returned neither a tool call nor text");
  }
  return { type: "text", text };
}
