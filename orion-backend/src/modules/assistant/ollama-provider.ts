import { env } from "@/config/env.js";
import { performance } from "node:perf_hooks";
import { logger } from "@/shared/logging/logger.js";
import type { AssistantToolDefinition, LLMCompletion, LLMProvider } from "./llm-provider.js";
import { parseOllamaStructuredResponse } from "./structured-response.js";

type OllamaErrorCode =
  | "model_not_found"
  | "connection_failed"
  | "timeout"
  | "cancelled"
  | "overloaded"
  | "invalid_response"
  | "http_error";

export class OllamaProviderError extends Error {
  constructor(
    readonly code: OllamaErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "OllamaProviderError";
  }
}

type OllamaProviderOptions = {
  baseUrl?: string;
  model?: string;
  contextSize?: number;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  request?: typeof fetch;
};

type InferenceWaiter = {
  signal: AbortSignal;
  resolve: (release: () => void) => void;
  reject: (error: unknown) => void;
  onAbort: () => void;
};

let activeInferenceCount = 0;
const inferenceWaiters: InferenceWaiter[] = [];

function releaseInferenceSlot(): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeInferenceCount -= 1;

    while (activeInferenceCount < env.LLM_MAX_CONCURRENT_REQUESTS && inferenceWaiters.length > 0) {
      const waiter = inferenceWaiters.shift()!;
      waiter.signal.removeEventListener("abort", waiter.onAbort);
      if (waiter.signal.aborted) {
        waiter.reject(waiter.signal.reason);
        continue;
      }
      activeInferenceCount += 1;
      waiter.resolve(releaseInferenceSlot());
    }
  };
}

function acquireInferenceSlot(signal: AbortSignal): Promise<() => void> {
  if (signal.aborted) return Promise.reject(signal.reason);
  if (activeInferenceCount < env.LLM_MAX_CONCURRENT_REQUESTS) {
    activeInferenceCount += 1;
    return Promise.resolve(releaseInferenceSlot());
  }
  if (inferenceWaiters.length >= env.LLM_MAX_QUEUED_REQUESTS) {
    return Promise.reject(new OllamaProviderError("overloaded", "Ollama inference queue is full"));
  }

  return new Promise((resolve, reject) => {
    const waiter: InferenceWaiter = {
      signal,
      resolve,
      reject,
      onAbort: () => {
        const index = inferenceWaiters.indexOf(waiter);
        if (index >= 0) inferenceWaiters.splice(index, 1);
        reject(signal.reason);
      },
    };
    inferenceWaiters.push(waiter);
    signal.addEventListener("abort", waiter.onAbort, { once: true });
    if (signal.aborted) waiter.onAbort();
  });
}

function ollamaTools(tools: AssistantToolDefinition[]) {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.input_schema,
    },
  }));
}

function ollamaTimingFields(value: unknown) {
  if (typeof value !== "object" || value === null) return {};
  const metrics = value as Record<string, unknown>;
  const durationMs = (key: string) => {
    const duration = metrics[key];
    return typeof duration === "number" && Number.isFinite(duration) && duration >= 0
      ? Math.round(duration / 1_000_000)
      : undefined;
  };
  const tokenCount = (key: string) => {
    const count = metrics[key];
    return typeof count === "number" && Number.isInteger(count) && count >= 0 ? count : undefined;
  };
  return {
    ...(durationMs("load_duration") === undefined ? {} : { modelLoadMs: durationMs("load_duration") }),
    ...(durationMs("prompt_eval_duration") === undefined ? {} : { promptEvaluationMs: durationMs("prompt_eval_duration") }),
    ...(durationMs("eval_duration") === undefined ? {} : { generationMs: durationMs("eval_duration") }),
    ...(tokenCount("prompt_eval_count") === undefined ? {} : { promptTokens: tokenCount("prompt_eval_count") }),
    ...(tokenCount("eval_count") === undefined ? {} : { generatedTokens: tokenCount("eval_count") }),
  };
}

export class OllamaProvider implements LLMProvider {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly contextSize: number;
  private readonly temperature: number;
  private readonly maxOutputTokens: number;
  private readonly timeoutMs: number;
  private readonly request: typeof fetch;

  constructor(options: OllamaProviderOptions = {}) {
    this.baseUrl = (options.baseUrl ?? env.OLLAMA_BASE_URL).replace(/\/+$/, "");
    this.model = options.model ?? env.OLLAMA_MODEL;
    this.contextSize = options.contextSize ?? env.LLM_CONTEXT_SIZE;
    this.temperature = options.temperature ?? env.LLM_TEMPERATURE;
    this.maxOutputTokens = options.maxOutputTokens ?? env.LLM_MAX_OUTPUT_TOKENS;
    this.timeoutMs = options.timeoutMs ?? env.LLM_TIMEOUT_MS;
    this.request = options.request ?? fetch;
  }

  async complete(params: {
    system: string;
    userMessage: string;
    tools: AssistantToolDefinition[];
    signal?: AbortSignal;
    conversationHistory?: Array<{ role: "user" | "assistant"; content: string }>;
  }): Promise<LLMCompletion> {
    const startedAt = performance.now();
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const signal = params.signal ? AbortSignal.any([timeoutSignal, params.signal]) : timeoutSignal;
    let releaseSlot: (() => void) | undefined;
    try {
      releaseSlot = await acquireInferenceSlot(signal);
    } catch (error) {
      if (error instanceof OllamaProviderError) throw error;
      const code = params.signal?.aborted ? "cancelled" : signal.aborted ? "timeout" : "overloaded";
      logger.warn({
        model: this.model,
        durationMs: Math.round(performance.now() - startedAt),
        result: code,
      }, "Ollama inference did not start");
      throw new OllamaProviderError(code, `Ollama request ${code}`, { cause: error });
    }

    let response: Response;
    try {
      response = await this.request(`${this.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal,
        body: JSON.stringify({
          model: this.model,
          stream: false,
          think: false,
          messages: [
            { role: "system", content: params.system },
            ...(params.conversationHistory ?? []),
            { role: "user", content: params.userMessage },
          ],
          tools: ollamaTools(params.tools),
          options: {
            num_ctx: this.contextSize,
            temperature: this.temperature,
            num_predict: this.maxOutputTokens,
          },
        }),
      });
    } catch (error) {
      releaseSlot();
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
        const code = params.signal?.aborted ? "cancelled" : "timeout";
        logger.warn({
          model: this.model,
          durationMs: Math.round(performance.now() - startedAt),
          result: code,
        }, "Ollama inference did not complete");
        throw new OllamaProviderError(code, `Ollama request ${code}`, { cause: error });
      }
      logger.warn({
        model: this.model,
        durationMs: Math.round(performance.now() - startedAt),
        result: "connection_failed",
      }, "Ollama inference did not complete");
      throw new OllamaProviderError("connection_failed", "Could not connect to the local Ollama server", {
        cause: error,
      });
    }
    releaseSlot();

    if (!response.ok) {
      if (response.status === 404) {
        logger.error({
          model: this.model,
          statusCode: response.status,
          durationMs: Math.round(performance.now() - startedAt),
          result: "model_not_found",
        }, "Ollama inference failed");
        throw new OllamaProviderError("model_not_found", `Ollama model "${this.model}" was not found`);
      }
      logger.error({
        model: this.model,
        statusCode: response.status,
        durationMs: Math.round(performance.now() - startedAt),
        result: "http_error",
      }, "Ollama inference failed");
      throw new OllamaProviderError("http_error", `Ollama request failed with status ${response.status}`);
    }

    let result: unknown;
    try {
      result = await response.json();
    } catch (error) {
      logger.error({
        model: this.model,
        durationMs: Math.round(performance.now() - startedAt),
        result: "invalid_response",
      }, "Ollama inference failed");
      throw new OllamaProviderError("invalid_response", "Ollama returned invalid JSON", { cause: error });
    }

    if (typeof result === "object" && result !== null && "error" in result && typeof result.error === "string") {
      const errorMessage = result.error.toLowerCase();
      if (errorMessage.includes("model") && errorMessage.includes("not found")) {
        logger.error({
          model: this.model,
          durationMs: Math.round(performance.now() - startedAt),
          result: "model_not_found",
        }, "Ollama inference failed");
        throw new OllamaProviderError("model_not_found", `Ollama model "${this.model}" was not found`);
      }
      logger.error({
        model: this.model,
        durationMs: Math.round(performance.now() - startedAt),
        result: "http_error",
        error: result.error,
      }, "Ollama inference failed");
      throw new OllamaProviderError("http_error", `Ollama request failed: ${result.error}`);
    }

    try {
      const completion = parseOllamaStructuredResponse(result);
      logger.info({
        model: this.model,
        durationMs: Math.round(performance.now() - startedAt),
        result: "success",
        completionType: completion.type,
        ...ollamaTimingFields(result),
      }, "Ollama inference completed");
      return completion;
    } catch (error) {
      logger.error({
        model: this.model,
        durationMs: Math.round(performance.now() - startedAt),
        result: "invalid_response",
      }, "Ollama inference failed");
      throw new OllamaProviderError("invalid_response", "Ollama returned an invalid completion", {
        cause: error,
      });
    }
  }
}
