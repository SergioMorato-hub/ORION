import { describe, expect, it, vi } from "vitest";
import { OllamaProvider, OllamaProviderError } from "./ollama-provider.js";
import { createLLMProvider } from "./provider-factory.js";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("OllamaProvider", () => {
  it("envía la solicitud estructurada al servidor local y convierte una tool call", async () => {
    const request = vi.fn().mockResolvedValue(
      jsonResponse({
        message: {
          role: "assistant",
          content: "",
          tool_calls: [{ function: { name: "create_task", arguments: { title: "Estudiar inglés" } } }],
        },
      }),
    );
    const provider = new OllamaProvider({
      baseUrl: "http://ollama:11434/",
      model: "qwen3:4b-instruct",
      contextSize: 4096,
      temperature: 0.1,
      maxOutputTokens: 384,
      timeoutMs: 60_000,
      request,
    });

    await expect(
      provider.complete({
        system: "Interpreta el mensaje",
        userMessage: "Mañana quiero estudiar inglés",
        conversationHistory: [
          { role: "user", content: "Añade estudiar inglés" },
          { role: "assistant", content: "He añadido la tarea «Estudiar inglés»." },
        ],
        tools: [{
          name: "create_task",
          description: "Create a task",
          input_schema: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
        }],
      }),
    ).resolves.toEqual({
      type: "tool_call",
      name: "create_task",
      input: { title: "Estudiar inglés" },
    });

    expect(request).toHaveBeenCalledWith(
      "http://ollama:11434/api/chat",
      expect.objectContaining({ method: "POST" }),
    );
    const body = JSON.parse(request.mock.calls[0]?.[1].body);
    expect(body.model).toBe("qwen3:4b-instruct");
    expect(body.options).toEqual({ num_ctx: 4096, temperature: 0.1, num_predict: 384 });
    expect(body.tools[0].function.name).toBe("create_task");
    expect(body.messages.slice(1, 3)).toEqual([
      { role: "user", content: "Añade estudiar inglés" },
      { role: "assistant", content: "He añadido la tarea «Estudiar inglés»." },
    ]);
  });

  it("convierte varias tool calls de Ollama en un plan que el backend puede validar", async () => {
    const provider = new OllamaProvider({
      request: vi.fn().mockResolvedValue(jsonResponse({
        message: {
          role: "assistant",
          content: "",
          tool_calls: [
            { function: { name: "create_project", arguments: { name: "Proyecto Alfa" } } },
            { function: { name: "create_project", arguments: { name: "Proyecto Beta" } } },
          ],
        },
      })),
    });

    await expect(provider.complete({ system: "", userMessage: "Crea dos proyectos", tools: [] }))
      .resolves.toEqual({
        type: "tool_call",
        name: "execute_plan",
        input: {
          steps: [
            { name: "create_project", input: { name: "Proyecto Alfa" } },
            { name: "create_project", input: { name: "Proyecto Beta" } },
          ],
        },
      });
  });

  it("limita a una inferencia activa y rechaza solicitudes cuando la cola acotada se llena", async () => {
      const pendingResponses: Array<(response: Response) => void> = [];
      const request = vi.fn().mockImplementation(() =>
        new Promise<Response>((resolve) => pendingResponses.push(resolve)),
      );
      const provider = new OllamaProvider({ request });
      const invoke = () => provider.complete({ system: "", userMessage: "hola", tools: [] });

      const first = invoke();
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
      const second = invoke();
      const third = invoke();

      await expect(invoke()).rejects.toMatchObject({ code: "overloaded" });
      expect(request).toHaveBeenCalledTimes(1);

      pendingResponses[0]!(jsonResponse({ message: { role: "assistant", content: "ok" } }));
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
      pendingResponses[1]!(jsonResponse({ message: { role: "assistant", content: "ok" } }));
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3));
      pendingResponses[2]!(jsonResponse({ message: { role: "assistant", content: "ok" } }));

      await expect(Promise.all([first, second, third])).resolves.toHaveLength(3);
  });

  it("retira una inferencia cancelada mientras espera en la cola", async () => {
      const pendingResponses: Array<(response: Response) => void> = [];
      const request = vi.fn().mockImplementation(() =>
        new Promise<Response>((resolve) => pendingResponses.push(resolve)),
      );
      const provider = new OllamaProvider({ request });
      const first = provider.complete({ system: "", userMessage: "primero", tools: [] });
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));

      const controller = new AbortController();
      const cancelled = provider.complete({
        system: "",
        userMessage: "cancelado",
        tools: [],
        signal: controller.signal,
      });
      controller.abort();
      await expect(cancelled).rejects.toMatchObject({ code: "cancelled" });

      const third = provider.complete({ system: "", userMessage: "tercero", tools: [] });
      pendingResponses[0]!(jsonResponse({ message: { role: "assistant", content: "ok" } }));
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
      expect(request.mock.calls[1]?.[1].body).toContain("tercero");
      pendingResponses[1]!(jsonResponse({ message: { role: "assistant", content: "ok" } }));

      await expect(Promise.all([first, third])).resolves.toHaveLength(2);
  });

  it("distingue un modelo no descargado", async () => {
    const provider = new OllamaProvider({
      model: "missing-model",
      request: vi.fn().mockResolvedValue(jsonResponse({ error: "model not found" }, 404)),
    });

    await expect(provider.complete({ system: "", userMessage: "hola", tools: [] }))
      .rejects.toMatchObject({ code: "model_not_found" });
  });

  it("distingue fallo de conexión y timeout", async () => {
    const offline = new OllamaProvider({
      request: vi.fn().mockRejectedValue(new TypeError("fetch failed")),
    });
    const timedOut = new OllamaProvider({
      request: vi.fn().mockRejectedValue(new DOMException("timed out", "TimeoutError")),
    });

    await expect(offline.complete({ system: "", userMessage: "hola", tools: [] }))
      .rejects.toMatchObject({ code: "connection_failed" });
    await expect(timedOut.complete({ system: "", userMessage: "hola", tools: [] }))
      .rejects.toMatchObject({ code: "timeout" });
  });

  it("preserva la cancelación explícita de la solicitud", async () => {
    const controller = new AbortController();
    const request = vi.fn().mockImplementation(async (_url, options) => {
      controller.abort();
      options.signal.throwIfAborted();
    });
    const provider = new OllamaProvider({ request });

    await expect(provider.complete({
      system: "",
      userMessage: "hola",
      tools: [],
      signal: controller.signal,
    })).rejects.toMatchObject({ code: "cancelled" });
  });

  it("acepta textos cuando Ollama devuelve una lista de tool calls vacía", async () => {
    const provider = new OllamaProvider({
      request: vi.fn().mockResolvedValue(jsonResponse({
        message: { role: "assistant", content: "Lo haré.", tool_calls: [] },
      })),
    });

    await expect(provider.complete({ system: "", userMessage: "hola", tools: [] }))
      .resolves.toEqual({ type: "text", text: "Lo haré." });
  });

  it("detecta un error de modelo aunque la respuesta HTTP sea exitosa", async () => {
    const provider = new OllamaProvider({
      model: "missing-model",
      request: vi.fn().mockResolvedValue(jsonResponse({ error: "model 'missing-model' not found" }, 200)),
    });

    await expect(provider.complete({ system: "", userMessage: "hola", tools: [] }))
      .rejects.toMatchObject({ code: "model_not_found" });
  });

  it("rechaza una respuesta inválida de Ollama", async () => {
    const provider = new OllamaProvider({
      request: vi.fn().mockResolvedValue(jsonResponse({ message: { role: "assistant", content: "" } })),
    });
    await expect(provider.complete({ system: "", userMessage: "hola", tools: [] }))
      .rejects.toBeInstanceOf(OllamaProviderError);
  });

  it("selecciona Ollama como único proveedor de ejecución configurado", () => {
    expect(createLLMProvider()).toBeInstanceOf(OllamaProvider);
  });
});
