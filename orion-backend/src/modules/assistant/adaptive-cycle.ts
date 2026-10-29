import { env } from "@/config/env.js";
import { z } from "zod/v4";
import type { AssistantInterpretationContext, AssistantIntent } from "./intent-parser.js";

export type AdaptiveStepResult = {
  response: string;
  toolCalls?: number;
  events?: Array<{ name: string; data: Record<string, unknown> }>;
};

export type AdaptiveCycleResult = {
  response: string;
  intent: AssistantIntent;
  finalIntent: AssistantIntent;
  events: AdaptiveStepResult["events"];
  modelCalls: number;
  toolCalls: number;
  iterations: number;
};

const readIntents = new Set<AssistantIntent["type"]>([
  "list_tasks",
  "list_today_tasks",
  "list_habits",
  "list_overdue_tasks",
  "list_projects",
  "get_statistics",
  "get_schedule",
  "plan_day",
]);
const toolObservationSchema = z.object({
  tool: z.string().min(1).max(80),
  status: z.literal("succeeded"),
  result: z.string().min(1).max(12_000),
}).strict();

function intentSignature(intent: AssistantIntent) {
  return JSON.stringify(intent);
}

function failureResponse(completed: string[], error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String(error.code)
    : "";
  const reason = code === "overloaded"
    ? "el asistente está ocupado"
    : code === "timeout"
      ? "se agotó el tiempo de espera"
      : "ORION no pudo confirmar la operación";
  const partial = completed.length ? `Pasos verificados:\n${completed.join("\n")}\n\n` : "";
  return `${partial}No pude completar el siguiente paso (${reason}); no lo doy por realizado.`;
}

export async function runAdaptiveAssistantCycle(options: {
  originalMessage: string;
  initialIntent: AssistantIntent;
  context: AssistantInterpretationContext;
  execute: (intent: AssistantIntent) => Promise<AdaptiveStepResult>;
  planNext: (
    previous: { name: AssistantIntent["type"]; result: string },
    signal: AbortSignal,
  ) => Promise<AssistantIntent>;
  adaptive?: boolean;
  logger?: (error: unknown, stage: "tool_execution" | "follow_up_planning") => void;
  startedAt?: number;
  limits?: Partial<{ iterations: number; modelCalls: number; toolCalls: number; turnMs: number }>;
}): Promise<AdaptiveCycleResult> {
  const startedAt = options.startedAt ?? Date.now();
  const limits = {
    iterations: options.limits?.iterations ?? env.ASSISTANT_MAX_ITERATIONS,
    modelCalls: options.limits?.modelCalls ?? env.ASSISTANT_MAX_MODEL_CALLS,
    toolCalls: options.limits?.toolCalls ?? env.ASSISTANT_MAX_TOOL_CALLS,
    turnMs: options.limits?.turnMs ?? env.ASSISTANT_MAX_TURN_MS,
  };
  const expiresAt = startedAt + limits.turnMs;
  const completed: string[] = [];
  const events: NonNullable<AdaptiveStepResult["events"]> = [];
  const seen = new Set<string>();
  let intent = options.initialIntent;
  let modelCalls = 1;
  let toolCalls = 0;
  let iterations = 0;
  let previous: { name: AssistantIntent["type"]; result: string } | undefined;

  while (true) {
    if (Date.now() >= expiresAt) {
      return {
        response: `${completed.length ? `Pasos verificados:\n${completed.join("\n")}\n\n` : ""}Se agotó el tiempo total del turno; no se ejecutó el siguiente paso.`,
        intent: options.initialIntent,
        finalIntent: options.initialIntent,
        events,
        modelCalls,
        toolCalls,
        iterations,
      };
    }
    const callCount = intent.type === "execute_plan" ? intent.input.steps.length : 1;
    if (toolCalls + callCount > limits.toolCalls) {
      return {
        response: `${completed.length ? `Pasos verificados:\n${completed.join("\n")}\n\n` : ""}Alcancé el límite de herramientas; no ejecuté el siguiente paso.`,
        intent: options.initialIntent,
        finalIntent: options.initialIntent,
        events,
        modelCalls,
        toolCalls,
        iterations,
      };
    }
    const signature = intentSignature(intent);
    if (seen.has(signature)) {
      return {
        response: `${completed.length ? `Pasos verificados:\n${completed.join("\n")}\n\n` : ""}Detuve el plan porque el siguiente paso repetía una acción anterior.`,
        intent: options.initialIntent,
        finalIntent: options.initialIntent,
        events,
        modelCalls,
        toolCalls,
        iterations,
      };
    }
    seen.add(signature);

    let result: AdaptiveStepResult;
    try {
      result = await options.execute(intent);
    } catch (error) {
      options.logger?.(error, "tool_execution");
      return {
        response: failureResponse(completed, error),
        intent: options.initialIntent,
        finalIntent: options.initialIntent,
        events,
        modelCalls,
        toolCalls,
        iterations,
      };
    }
    toolCalls += result.toolCalls ?? callCount;
    events.push(...(result.events ?? []));
    completed.push(result.response);

    if (options.adaptive === false || (
      (!readIntents.has(intent.type) && !readIntents.has(options.initialIntent.type)) ||
      intent.type === "execute_plan"
    )) {
      return {
        response: result.response,
        intent: options.initialIntent,
        finalIntent: intent,
        events,
        modelCalls,
        toolCalls,
        iterations,
      };
    }
    if (iterations >= limits.iterations || modelCalls >= limits.modelCalls) {
      return {
        response: `${result.response}\n\nHe detenido la planificación al alcanzar el límite configurado; no se ejecutaron más acciones.`,
        intent: options.initialIntent,
        finalIntent: intent,
        events,
        modelCalls,
        toolCalls,
        iterations,
      };
    }
    const remainingMs = expiresAt - Date.now();
    if (remainingMs <= 0) {
      return {
        response: `${result.response}\n\nSe agotó el tiempo total del turno; no se ejecutaron más acciones.`,
        intent: options.initialIntent,
        finalIntent: intent,
        events,
        modelCalls,
        toolCalls,
        iterations,
      };
    }

    previous = {
      name: intent.type,
      result: JSON.stringify(toolObservationSchema.parse({
        tool: intent.type,
        status: "succeeded",
        result: result.response,
      })),
    };
    try {
      const stepSignal = AbortSignal.timeout(remainingMs);
      const signal = options.context.signal
        ? AbortSignal.any([stepSignal, options.context.signal])
        : stepSignal;
      intent = await options.planNext(previous, signal);
      modelCalls += 1;
      iterations += 1;
    } catch (error) {
      options.logger?.(error, "follow_up_planning");
      return {
        response: `${result.response}\n\nHe verificado el resultado anterior, pero no pude decidir un paso adicional. No afirmaré que se completó otra acción.`,
        intent: options.initialIntent,
        finalIntent: intent,
        events,
        modelCalls,
        toolCalls,
        iterations,
      };
    }

    if (intent.type === "text") {
      return {
        response: `${completed.join("\n")}\n\n${intent.text}`,
        intent: options.initialIntent,
        finalIntent: intent,
        events,
        modelCalls,
        toolCalls,
        iterations,
      };
    }
    if (intent.type === "ask_clarification" || intent.type === "unknown" || intent.type === "cancel_pending_operation") {
      const response = intent.type === "ask_clarification"
        ? intent.input.question
        : intent.type === "unknown"
          ? result.response
          : "He detenido el plan.";
      return { response, intent: options.initialIntent, finalIntent: intent, events, modelCalls, toolCalls, iterations };
    }
    if (readIntents.has(options.initialIntent.type) && !readIntents.has(intent.type)) {
      return {
        response: `${completed.join("\n")}\n\nNo ejecutaré cambios en tus datos a partir de una consulta de solo lectura.`,
        intent: options.initialIntent,
        finalIntent: intent,
        events,
        modelCalls,
        toolCalls,
        iterations,
      };
    }
  }
}
