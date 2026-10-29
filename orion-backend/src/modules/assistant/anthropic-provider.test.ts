import { describe, expect, it, vi } from "vitest";
import { AnthropicProvider } from "./anthropic-provider.js";

describe("AnthropicProvider", () => {
  it("envía tool definitions y convierte tool_use en una respuesta estructurada", async () => {
    const request = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          content: [{ type: "tool_use", name: "create_task", input: { title: "Llamar a Pedro" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const provider = new AnthropicProvider("test-key", request);

    const result = await provider.complete({
      system: "Interpreta el mensaje",
      userMessage: "Añade llamar a Pedro",
      tools: [
        {
          name: "create_task",
          description: "Create a task",
          input_schema: { type: "object", properties: {}, required: ["title"] },
        },
      ],
    });

    expect(request).toHaveBeenCalledWith(
      "https://api.anthropic.com/v1/messages",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "x-api-key": "test-key",
          "anthropic-version": "2023-06-01",
        }),
      }),
    );
    expect(JSON.parse(request.mock.calls[0]?.[1].body).tools[0].name).toBe("create_task");
    expect(result).toEqual({
      type: "tool_call",
      name: "create_task",
      input: { title: "Llamar a Pedro" },
    });
  });

  it("no inicia una petición sin una clave Anthropic", async () => {
    const request = vi.fn();
    const provider = new AnthropicProvider(undefined, request);

    await expect(
      provider.complete({ system: "", userMessage: "hola", tools: [] }),
    ).rejects.toThrow("ANTHROPIC_API_KEY is required");
    expect(request).not.toHaveBeenCalled();
  });

  it("no expone el cuerpo de error de Anthropic, que podría contener datos sensibles", async () => {
    const request = vi.fn().mockResolvedValue(
      new Response("sensitive error body", { status: 429 }),
    );
    const provider = new AnthropicProvider("test-key", request);

    await expect(
      provider.complete({ system: "", userMessage: "hola", tools: [] }),
    ).rejects.toThrow("Anthropic request failed with status 429");
  });
});
