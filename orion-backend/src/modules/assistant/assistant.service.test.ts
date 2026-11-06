import { describe, expect, it, vi } from "vitest";
import { env } from "@/config/env.js";
import {
  continueAssistantTurn,
  executeAndVerifyAssistantIntent,
  executeAssistantIntent,
  interpretAssistantMessage,
} from "./assistant.service.js";
import { runAdaptiveAssistantCycle } from "./adaptive-cycle.js";
import {
  assistantTools,
  interpretMessage,
  limitConversationHistory,
  needsTaskReferenceContext,
  parseAssistantIntent,
  selectAssistantTools,
} from "./intent-parser.js";
import type { Prisma } from "@prisma/client";
import type { AssistantToolDefinition, LLMProvider } from "./llm-provider.js";

describe("assistant core", () => {
  it("interpreta y valida la creación de una tarea mediante una herramienta", async () => {
    const complete = vi.fn().mockResolvedValue({
      type: "tool_call",
      name: "create_task",
      input: { title: "Llamar a Pedro", priority: "HIGH" },
    });
    const provider: LLMProvider = { complete };

    const intent = await interpretAssistantMessage("Registra una llamada a Pedro como tarea", provider);

    expect(intent).toEqual({
      type: "create_task",
      input: { title: "Llamar a Pedro", priority: "HIGH" },
    });
    expect(complete).toHaveBeenCalledOnce();
    expect(complete.mock.calls[0]?.[0].tools.map((tool: AssistantToolDefinition) => tool.name)).toContain("create_task");
  });

  it("pide aclaración en vez de ejecutar un intervalo de tarea inválido", async () => {
    const intent = await interpretAssistantMessage("Programa comida familiar el sábado", {
      complete: vi.fn().mockResolvedValue({
        type: "tool_call",
        name: "create_task",
        input: {
          title: "Comida familiar",
          dueAt: "2026-10-17T13:00:00.000Z",
          endAt: "2026-10-17T12:00:00.000Z",
        },
      }),
    });

    expect(intent).toEqual({
      type: "ask_clarification",
      input: { question: "No he podido interpretar un horario válido. ¿Qué hora de inicio y fin quieres para la tarea?" },
    });
  });

  it("interpreta con el modelo una tarea sencilla sin fecha ni hora", async () => {
    const complete = vi.fn().mockResolvedValue({
      type: "tool_call",
      name: "create_task",
      input: { title: "Llamar a Pedro" },
    });
    const intent = await interpretAssistantMessage("Añade llamar a Pedro", { complete });

    expect(intent).toEqual({ type: "create_task", input: { title: "Llamar a Pedro" } });
    expect(complete).toHaveBeenCalledOnce();
  });

  it("interpreta con el modelo una consulta sobre las tareas de hoy", async () => {
    const complete = vi.fn().mockResolvedValue({
      type: "tool_call",
      name: "list_today_tasks",
      input: {},
    });
    const intent = await interpretAssistantMessage("¿Qué tengo hoy?", { complete });

    expect(intent).toEqual({ type: "list_today_tasks", input: {} });
    expect(complete).toHaveBeenCalledOnce();
  });

  it("encamina consultas de conflictos y huecos libres a herramientas de calendario", () => {
    expect(selectAssistantTools("¿Tengo solapes esta semana?").map((tool) => tool.name))
      .toContain("get_calendar_conflicts");
    expect(selectAssistantTools("¿Cuándo tengo un hueco de 2 horas?").map((tool) => tool.name))
      .toContain("find_free_slot");
    expect(selectAssistantTools("Mueve Preparar informe al próximo hueco libre").map((tool) => tool.name))
      .toContain("reschedule_task_to_next_free_slot");
  });

  it("valida duración de huecos antes de consultar disponibilidad", () => {
    const tools = selectAssistantTools("¿Cuándo tengo un hueco de 2 horas?");
    expect(parseAssistantIntent({
      type: "tool_call",
      name: "find_free_slot",
      input: { durationMinutes: 120 },
    }, tools)).toEqual({
      type: "find_free_slot",
      input: { durationMinutes: 120 },
    });
    expect(() => parseAssistantIntent({
      type: "tool_call",
      name: "find_free_slot",
      input: { durationMinutes: 0 },
    }, tools)).toThrow();
  });

  it("convierte la duración explícita de dos horas a 120 minutos antes de consultar al calendario", async () => {
    const complete = vi.fn().mockResolvedValue({
      type: "tool_call",
      name: "find_free_slot",
      input: { durationMinutes: 60 },
    });

    await expect(interpretMessage("¿Cuándo tengo un hueco de 2 horas?", { complete }))
      .resolves.toEqual({
        type: "find_free_slot",
        input: { durationMinutes: 120 },
      });
  });

  it("responde sobre los solapes consultando eventos y tareas persistidos del usuario", async () => {
    const tx = {
      user: { findUnique: vi.fn().mockResolvedValue({ timezone: "Europe/Madrid" }) },
      calendarEvent: {
        findMany: vi.fn().mockResolvedValue([{
          id: "event-1",
          title: "Reunión",
          startAt: new Date("2026-11-02T09:00:00.000Z"),
          endAt: new Date("2026-11-02T10:00:00.000Z"),
        }]),
      },
      task: {
        findMany: vi.fn().mockResolvedValue([{
          id: "task-1",
          title: "Preparar informe",
          dueAt: new Date("2026-11-02T09:30:00.000Z"),
          endAt: new Date("2026-11-02T10:30:00.000Z"),
          estimatedDuration: null,
        }]),
      },
    } as unknown as Prisma.TransactionClient;

    const result = await executeAssistantIntent(
      tx,
      "user-1",
      { type: "get_calendar_conflicts", input: { period: "week" } },
      new Date("2026-11-03T10:00:00.000Z"),
    );

    expect(result.response).toContain("1 solape");
    expect(result.response).toContain("Reunión");
    expect(result.response).toContain("Preparar informe");
    expect(tx.task.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: "user-1", status: { in: ["TODO", "IN_PROGRESS"] } }),
    }));
  });

  it("busca el primer hueco con la duración pedida después de descontar eventos y tareas", async () => {
    const tx = {
      user: { findUnique: vi.fn().mockResolvedValue({ timezone: "Europe/Madrid" }) },
      availabilityRule: {
        findMany: vi.fn().mockResolvedValue([{
          dayOfWeek: 1,
          startTime: "09:00",
          endTime: "17:00",
          type: "working",
        }]),
      },
      calendarEvent: {
        findMany: vi.fn().mockResolvedValue([{
          id: "event-1",
          title: "Reunión",
          startAt: new Date("2026-11-02T08:00:00.000Z"),
          endAt: new Date("2026-11-02T09:00:00.000Z"),
        }]),
      },
      task: {
        findMany: vi.fn().mockResolvedValue([{
          id: "task-1",
          title: "Preparar informe",
          dueAt: new Date("2026-11-02T09:00:00.000Z"),
          endAt: new Date("2026-11-02T09:30:00.000Z"),
          estimatedDuration: null,
        }]),
      },
    } as unknown as Prisma.TransactionClient;

    const result = await executeAssistantIntent(
      tx,
      "user-1",
      { type: "find_free_slot", input: { durationMinutes: 60 } },
      new Date("2026-11-02T07:00:00.000Z"),
    );

    expect(result.response).toContain("10:30–11:30");
    expect(tx.availabilityRule.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: "user-1", dayOfWeek: { in: expect.any(Array) } }),
    }));
  });

  it("no ofrece huecos dentro de un evento de día completo", async () => {
    const allDayEvent = {
      id: "all-day-event",
      title: "Festivo",
      startAt: new Date("2026-11-01T23:00:00.000Z"),
      endAt: new Date("2026-11-02T23:00:00.000Z"),
    };
    const tx = {
      user: { findUnique: vi.fn().mockResolvedValue({ timezone: "Europe/Madrid" }) },
      availabilityRule: {
        findMany: vi.fn().mockResolvedValue([{
          dayOfWeek: 1,
          startTime: "09:00",
          endTime: "17:00",
          type: "working",
        }]),
      },
      calendarEvent: {
        findMany: vi.fn().mockImplementation((args: { where: { allDay?: boolean } }) =>
          args.where.allDay === false ? [] : [allDayEvent]),
      },
      task: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as Prisma.TransactionClient;

    const result = await executeAssistantIntent(
      tx,
      "user-1",
      { type: "find_free_slot", input: { durationMinutes: 60 } },
      new Date("2026-11-02T07:00:00.000Z"),
    );

    expect(result.response).toContain("9 de noviembre");
  });

  it("mueve una tarea al hueco libre usando la duración persistida y una escritura compare-and-swap", async () => {
    const task = {
      id: "task-1",
      title: "Preparar informe",
      dueAt: new Date("2026-11-02T07:30:00.000Z"),
      endAt: new Date("2026-11-02T08:30:00.000Z"),
      estimatedDuration: 60,
      status: "TODO",
      updatedAt: new Date("2026-11-01T10:00:00.000Z"),
    };
    const taskFindMany = vi.fn()
      .mockResolvedValueOnce([task])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{
        ...task,
        dueAt: new Date("2026-11-02T08:30:00.000Z"),
        endAt: new Date("2026-11-02T09:30:00.000Z"),
      }]);
    const taskUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const taskFindFirst = vi.fn().mockResolvedValue({
      dueAt: new Date("2026-11-02T08:30:00.000Z"),
      endAt: new Date("2026-11-02T09:30:00.000Z"),
    });
    const tx = {
      user: { findUnique: vi.fn().mockResolvedValue({ timezone: "Europe/Madrid" }) },
      availabilityRule: {
        findMany: vi.fn().mockResolvedValue([{
          dayOfWeek: 1,
          startTime: "09:00",
          endTime: "17:00",
          type: "working",
        }]),
      },
      calendarEvent: { findMany: vi.fn().mockResolvedValue([]) },
      task: { findMany: taskFindMany, findFirst: taskFindFirst, updateMany: taskUpdateMany },
    } as unknown as Prisma.TransactionClient;

    const result = await executeAndVerifyAssistantIntent(
      tx,
      "user-1",
      { type: "reschedule_task_to_next_free_slot", input: { taskTitle: task.title } },
      new Date("2026-11-02T07:00:00.000Z"),
    );

    expect(result.response).toContain("He movido «Preparar informe»");
    expect(result.response).toContain("09:30–10:30");
    expect(taskUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: "task-1",
        userId: "user-1",
        updatedAt: task.updatedAt,
      }),
      data: {
        dueAt: new Date("2026-11-02T08:30:00.000Z"),
        endAt: new Date("2026-11-02T09:30:00.000Z"),
      },
    }));
    expect(result.scheduleEvidence).toEqual([{
      taskId: "task-1",
      dueAt: new Date("2026-11-02T08:30:00.000Z"),
      endAt: new Date("2026-11-02T09:30:00.000Z"),
    }]);
  });

  it("deja que el modelo responda conversacionalmente a un saludo", async () => {
    const complete = vi.fn().mockResolvedValue({ type: "text", text: "¡Hola! ¿En qué puedo ayudarte hoy?" });
    const intent = await interpretAssistantMessage("Hola", { complete });

    expect(intent).toEqual({ type: "text", text: "¡Hola! ¿En qué puedo ayudarte hoy?" });
    expect(complete).toHaveBeenCalledOnce();
  });

  it("valida los pasos de un plan y rechaza acciones destructivas", () => {
    const tools = selectAssistantTools("Crea tareas para estudiar y entrenar");
    expect(parseAssistantIntent({
      type: "tool_call",
      name: "execute_plan",
      input: {
        steps: [
          { name: "create_task", input: { title: "Estudiar" } },
          { name: "create_task", input: { title: "Entrenar" } },
        ],
      },
    }, tools)).toEqual({
      type: "execute_plan",
      input: {
        steps: [
          { type: "create_task", input: { title: "Estudiar" } },
          { type: "create_task", input: { title: "Entrenar" } },
        ],
      },
    });

    expect(() => parseAssistantIntent({
      type: "tool_call",
      name: "execute_plan",
      input: {
        steps: [
          { name: "create_task", input: { title: "Estudiar" } },
          { name: "delete_task", input: { taskTitle: "Tarea importante" } },
        ],
      },
    }, tools)).toThrow(/unsupported plan action/);
  });

  it("aplica el límite configurable de pasos del plan en el esquema y la validación", () => {
    const tools = selectAssistantTools("Crea varias tareas y proyectos relacionados");
    const planTool = tools.find((tool) => tool.name === "execute_plan");
    expect(planTool?.input_schema.properties.steps).toMatchObject({
      minItems: 2,
      maxItems: env.ASSISTANT_MAX_PLAN_STEPS,
    });

    const steps = Array.from({ length: env.ASSISTANT_MAX_PLAN_STEPS }, (_, index) => ({
      name: "create_task",
      input: { title: `Tarea ${index + 1}` },
    }));
    expect(parseAssistantIntent({ type: "tool_call", name: "execute_plan", input: { steps } }, tools))
      .toMatchObject({ type: "execute_plan" });
    expect(() => parseAssistantIntent({
      type: "tool_call",
      name: "execute_plan",
      input: { steps: [...steps, { name: "create_task", input: { title: "Exceso" } }] },
    }, tools)).toThrow();
  });

  it("usa el resultado real de una consulta para continuar una petición compuesta de solo lectura", async () => {
    const provider: LLMProvider = {
      complete: vi.fn()
        .mockImplementationOnce(async (params) => {
          expect(params.userMessage).toContain("Pagar alquiler");
          expect(params.userMessage).toContain("assistant.response_style");
          return {
            type: "tool_call" as const,
            name: "list_habits",
            input: {},
          };
        })
        .mockResolvedValueOnce({ type: "text", text: "He consultado también tus hábitos." }),
    };
    const execute = vi.fn()
      .mockResolvedValueOnce({ response: "Estas son tus tareas:\n• Pagar alquiler" })
      .mockResolvedValueOnce({ response: "Tus hábitos:\n• Leer" });

    const result = await continueAssistantTurn(
      "Consulta mis tareas pendientes y mis hábitos",
      { type: "list_tasks", input: {} },
      {
        providerTimestamp: new Date("2026-10-22T10:00:00Z"),
        timezone: "Europe/Madrid",
        personalContext: {
          user: { name: "Sergio", timezone: "Europe/Madrid" },
          now: {
            iso: "2026-10-22T10:00:00.000Z",
            local: "jueves 22 de octubre de 2026, 12:00",
            timezone: "Europe/Madrid",
            weekday: "jueves",
          },
          habits: [],
          projects: [],
          openTasks: [{ title: "Pagar alquiler", dueAt: null, priority: "HIGH" }],
          todayTasks: [],
          todayEvents: [],
          availability: [],
          preferences: [{ key: "assistant.response_style", value: "concise" }],
          overdueCount: 0,
          stats: { completedThisWeek: 0, habitsDoneThisWeek: 0 },
        },
      },
      execute,
      provider,
    );

    expect(provider.complete).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls.map(([intent]) => intent.type)).toEqual(["list_tasks", "list_habits"]);
    expect(result.response).toContain("Tus hábitos");
    expect(result.response).toContain("He consultado también tus hábitos");
    expect(result.toolCalls).toBe(2);
    expect(result.iterations).toBe(2);
  });

  it("mantiene los resultados vacíos reales y no inventa una acción siguiente", async () => {
    const provider: LLMProvider = {
      complete: vi.fn().mockResolvedValue({ type: "text", text: "No hay tareas que priorizar." }),
    };
    const execute = vi.fn().mockResolvedValue({ response: "No tienes tareas pendientes." });

    const result = await continueAssistantTurn(
      "Consulta mis tareas y organiza la más importante",
      { type: "list_tasks", input: {} },
      { providerTimestamp: new Date("2026-10-22T10:00:00Z"), timezone: "UTC" },
      execute,
      provider,
    );

    expect(execute).toHaveBeenCalledOnce();
    expect(result.response).toContain("No tienes tareas pendientes.");
    expect(result.response).toContain("No hay tareas que priorizar.");
  });

  it("permite al modelo resumir el resultado de una consulta de solo lectura", async () => {
    const provider: LLMProvider = {
      complete: vi.fn().mockResolvedValue({ type: "text", text: "No hay nada más que hacer." }),
    };
    const execute = vi.fn().mockResolvedValue({ response: "No tienes tareas pendientes." });

    const result = await continueAssistantTurn(
      "¿Qué tareas tengo para hoy?",
      { type: "list_today_tasks", input: {} },
      { providerTimestamp: new Date("2026-10-22T10:00:00Z"), timezone: "UTC" },
      execute,
      provider,
    );

    expect(result.response).toContain("No tienes tareas pendientes.");
    expect(result.response).toContain("No hay nada más que hacer.");
    expect(provider.complete).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledOnce();
  });

  it("no ejecuta una escritura propuesta después de una consulta de solo lectura", async () => {
    const provider: LLMProvider = {
      complete: vi.fn().mockResolvedValue({
        type: "tool_call",
        name: "delete_task",
        input: { taskTitle: "Pagar alquiler" },
      }),
    };
    const execute = vi.fn().mockResolvedValue({ response: "Estas son tus tareas:\n• Pagar alquiler" });

    const result = await continueAssistantTurn(
      "Consulta mis tareas pendientes y crea un proyecto para la más importante",
      { type: "list_tasks", input: {} },
      { providerTimestamp: new Date("2026-10-22T10:00:00Z"), timezone: "UTC" },
      execute,
      provider,
    );

    expect(execute).toHaveBeenCalledOnce();
    expect(result.response).toContain("No ejecutaré cambios");
  });

  it("informa de un fallo parcial sin afirmar que el paso fallido se completó", async () => {
    const provider: LLMProvider = {
      complete: vi.fn().mockResolvedValue({
        type: "tool_call",
        name: "list_habits",
        input: {},
      }),
    };
    const execute = vi.fn()
      .mockResolvedValueOnce({ response: "Estas son tus tareas:\n• Pagar alquiler" })
      .mockRejectedValueOnce(new Error("database details must not be exposed"));

    const result = await continueAssistantTurn(
      "Consulta mis tareas pendientes y mis hábitos",
      { type: "list_tasks", input: {} },
      { providerTimestamp: new Date("2026-10-22T10:00:00Z"), timezone: "UTC" },
      execute,
      provider,
    );

    expect(result.response).toContain("Pasos verificados");
    expect(result.response.toLocaleLowerCase("es")).toContain("no pude completar");
    expect(result.response).not.toContain("database details");
  });

  it("detiene el ciclo al alcanzar el límite temporal antes de ejecutar una herramienta", async () => {
    const execute = vi.fn();
    const result = await runAdaptiveAssistantCycle({
      originalMessage: "Consulta mis tareas",
      initialIntent: { type: "list_tasks", input: {} },
      context: { providerTimestamp: new Date(), timezone: "UTC" },
      execute,
      planNext: vi.fn(),
      startedAt: Date.now() - env.ASSISTANT_MAX_TURN_MS,
    });

    expect(execute).not.toHaveBeenCalled();
    expect(result.response).toContain("Se agotó el tiempo total");
  });

  it("aplica límites separados de iteraciones, llamadas al modelo y herramientas", async () => {
    const execute = vi.fn().mockResolvedValue({ response: "Consulta completada." });
    const planNext = vi.fn().mockResolvedValue({ type: "list_habits", input: {} });
    const result = await runAdaptiveAssistantCycle({
      originalMessage: "Consulta mis tareas y hábitos",
      initialIntent: { type: "list_tasks", input: {} },
      context: { providerTimestamp: new Date(), timezone: "UTC" },
      execute,
      planNext,
      limits: { iterations: 1, modelCalls: 2, toolCalls: 2, turnMs: 10_000 },
    });

    expect(execute).toHaveBeenCalledTimes(2);
    expect(planNext).toHaveBeenCalledOnce();
    expect(result.iterations).toBe(1);
    expect(result.modelCalls).toBe(2);
    expect(result.toolCalls).toBe(2);
    expect(result.response).toContain("límite configurado");

    const toolLimited = await runAdaptiveAssistantCycle({
      originalMessage: "Consulta mis tareas y hábitos",
      initialIntent: { type: "list_tasks", input: {} },
      context: { providerTimestamp: new Date(), timezone: "UTC" },
      execute: vi.fn().mockResolvedValue({ response: "Consulta completada." }),
      planNext: vi.fn().mockResolvedValue({ type: "list_habits", input: {} }),
      limits: { iterations: 5, modelCalls: 5, toolCalls: 1, turnMs: 10_000 },
    });

    expect(toolLimited.toolCalls).toBe(1);
    expect(toolLimited.response).toContain("límite de herramientas");

    const modelLimited = await runAdaptiveAssistantCycle({
      originalMessage: "Consulta mis tareas y hábitos",
      initialIntent: { type: "list_tasks", input: {} },
      context: { providerTimestamp: new Date(), timezone: "UTC" },
      execute: vi.fn().mockResolvedValue({ response: "Consulta completada." }),
      planNext: vi.fn(),
      limits: { iterations: 5, modelCalls: 1, toolCalls: 5, turnMs: 10_000 },
    });

    expect(modelLimited.modelCalls).toBe(1);
    expect(modelLimited.iterations).toBe(0);
    expect(modelLimited.response).toContain("límite configurado");
  });

  it("ejecuta un plan de varias operaciones en orden dentro de la transacción", async () => {
    const taskCreate = vi.fn()
      .mockResolvedValueOnce({ id: "task-1", title: "Estudiar" })
      .mockResolvedValueOnce({ id: "task-2", title: "Entrenar" });
    const tx = { task: { create: taskCreate } } as unknown as Prisma.TransactionClient;

    const result = await executeAssistantIntent(tx, "user-1", {
      type: "execute_plan",
      input: {
        steps: [
          { type: "create_task", input: { title: "Estudiar" } },
          { type: "create_task", input: { title: "Entrenar" } },
        ],
      },
    });
    expect(taskCreate).toHaveBeenCalledTimes(2);
    expect(result.response).toBe("He añadido la tarea «Estudiar».\nHe añadido la tarea «Entrenar».");
    expect(result.events).toEqual([
      { name: "task.created", data: { taskId: "task-1", title: "Estudiar" } },
      { name: "task.created", data: { taskId: "task-2", title: "Entrenar" } },
    ]);
  });

  it("verifica una escritura contra la fila persistida antes de devolver éxito", async () => {
    const create = vi.fn().mockResolvedValue({
      id: "task-verified",
      title: "Montar en bici",
      dueAt: null,
      endAt: null,
      priority: "MEDIUM",
      status: "TODO",
    });
    const findMany = vi.fn().mockResolvedValue([{
      id: "task-verified",
      title: "Montar en bici",
      status: "TODO",
      dueAt: null,
      endAt: null,
      priority: "MEDIUM",
      description: null,
      estimatedDuration: null,
    }]);
    const tx = { task: { create, findMany } } as unknown as Prisma.TransactionClient;

    const result = await executeAndVerifyAssistantIntent(tx, "user-1", {
      type: "create_task",
      input: { title: "Montar en bici" },
    });

    expect(result.response).toContain("Montar en bici");
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "user-1", id: { in: ["task-verified"] } },
    }));
  });

  it("no devuelve éxito si no se encuentra la escritura al verificarla", async () => {
    const tx = {
      task: {
        create: vi.fn().mockResolvedValue({ id: "missing", title: "Tarea" }),
        findMany: vi.fn().mockResolvedValue([]),
      },
    } as unknown as Prisma.TransactionClient;

    await expect(executeAndVerifyAssistantIntent(tx, "user-1", {
      type: "create_task",
      input: { title: "Tarea" },
    })).rejects.toThrow(/could not be verified/);
  });

  it("deja al modelo interpretar consultas de hábitos y tareas de hoy", async () => {
    const complete = vi.fn()
      .mockResolvedValueOnce({ type: "tool_call", name: "list_habits", input: {} })
      .mockResolvedValueOnce({ type: "tool_call", name: "list_today_tasks", input: {} });
    const habits = await interpretAssistantMessage("¿Qué hábitos tengo actualmente?", { complete });
    const today = await interpretAssistantMessage("¿Qué tareas tengo para hoy?", { complete });

    expect(habits).toEqual({ type: "list_habits", input: {} });
    expect(today).toEqual({ type: "list_today_tasks", input: {} });
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it("resuelve referencias temporales con el instante y timezone del usuario", async () => {
    const complete = vi.fn().mockResolvedValue({
      type: "tool_call",
      name: "create_task",
      input: { title: "Llamar mañana", dueAt: "2026-10-16T10:00:00+02:00" },
    });
    const provider: LLMProvider = { complete };

    await interpretAssistantMessage("Mañana quizá lo deje para más tarde", provider, {
      providerTimestamp: new Date("2026-10-15T20:00:00.000Z"),
      timezone: "Europe/Madrid",
    });

    expect(complete.mock.calls[0]?.[0].system).toContain("Europe/Madrid");
    expect(complete.mock.calls[0]?.[0].system).toContain("2026-10-15T20:00:00.000Z");
  });

  it("deja al modelo convertir una petición de tarea con fecha y prioridad en una herramienta", async () => {
    const complete = vi.fn().mockResolvedValue({
      type: "tool_call",
      name: "create_task",
      input: {
        title: "Estudiar inglés",
        dueAt: "2026-10-16T04:00:00.000Z",
        estimatedDuration: 30,
        priority: "MEDIUM",
      },
    });
    const intent = await interpretAssistantMessage(
      "Mañana a las seis quiero estudiar inglés durante media hora y darle prioridad media",
      { complete },
      {
        providerTimestamp: new Date("2026-10-15T20:00:00.000Z"),
        timezone: "Europe/Madrid",
      },
    );

    expect(intent).toMatchObject({
      type: "create_task",
      input: {
        title: "Estudiar inglés",
        dueAt: "2026-10-16T04:00:00.000Z",
        estimatedDuration: 30,
        priority: "MEDIUM",
      },
    });
    expect(complete).toHaveBeenCalledOnce();
  });

  it("deja al modelo pedir aclaración si una programación no incluye tarea", async () => {
    const complete = vi.fn().mockResolvedValue({
      type: "tool_call",
      name: "ask_clarification",
      input: { question: "¿Qué tarea quieres programar para esa fecha y hora?" },
    });
    const intent = await interpretAssistantMessage("Mañana a las seis", { complete });

    expect(intent).toEqual({
      type: "ask_clarification",
      input: { question: "¿Qué tarea quieres programar para esa fecha y hora?" },
    });
    expect(complete).toHaveBeenCalledOnce();
  });

  it("no reutiliza una aclaración que caducó hace más de quince minutos", async () => {
    const complete = vi.fn().mockResolvedValue({ type: "text", text: "¿Qué necesitas hacer?" });
    const intent = await interpretAssistantMessage("Montar en bici", { complete }, {
      providerTimestamp: new Date("2026-10-15T22:20:00.000Z"),
      timezone: "Europe/Madrid",
      conversationHistory: [
        {
          role: "user",
          content: "Pon una tarea para mañana",
          createdAt: new Date("2026-10-15T21:58:00.000Z"),
        },
        {
          role: "assistant",
          content: "¿Qué tarea quieres añadir?",
          createdAt: new Date("2026-10-15T21:59:00.000Z"),
        },
      ],
    });

    expect(intent).toEqual({ type: "text", text: "¿Qué necesitas hacer?" });
    expect(complete).toHaveBeenCalledOnce();
  });

  it("envía al modelo el contexto pendiente para que interprete una respuesta breve", async () => {
    const complete = vi.fn().mockResolvedValue({
      type: "tool_call",
      name: "create_task",
      input: {
        title: "Montar en bici",
        dueAt: "2026-10-16T07:00:00.000Z",
        endAt: "2026-10-16T09:00:00.000Z",
        estimatedDuration: 120,
      },
    });
    const intent = await interpretAssistantMessage(
      "Montar en bici",
      { complete },
      {
        providerTimestamp: new Date("2026-10-15T22:05:00.000Z"),
        timezone: "Europe/Madrid",
        pendingOperation: {
          version: 1,
          operation: {
            kind: "task",
            dueAt: "2026-10-16T07:00:00.000Z",
            endAt: "2026-10-16T09:00:00.000Z",
            timezone: "Europe/Madrid",
          },
        },
        conversationHistory: [
          { role: "user", content: "Pon una tarea para mañana de 9:00 a 11:00" },
          { role: "assistant", content: "¿Qué tarea quieres añadir?" },
        ],
      },
    );

    expect(intent).toMatchObject({
      type: "create_task",
      input: {
        title: "Montar en bici",
        dueAt: "2026-10-16T07:00:00.000Z",
        endAt: "2026-10-16T09:00:00.000Z",
        estimatedDuration: 120,
      },
    });
    expect(complete.mock.calls[0]?.[0].system).toContain('"kind":"task"');
    expect(complete.mock.calls[0]?.[0].conversationHistory).toHaveLength(2);
    expect(complete).toHaveBeenCalledOnce();
  });

  it("deja que el modelo decida si una respuesta del historial sigue siendo pertinente", async () => {
    const complete = vi.fn().mockResolvedValue({ type: "text", text: "¿Qué necesitas?" });
    const context = {
      providerTimestamp: new Date("2026-10-15T20:00:00.000Z"),
      timezone: "Europe/Madrid",
      conversationHistory: [
        { role: "user" as const, content: "Pon una tarea para mañana" },
        { role: "assistant" as const, content: "¿Qué tarea quieres añadir?" },
      ],
    };
    const followup = await interpretAssistantMessage("Montar en bici", { complete }, context);

    expect(followup).toEqual({ type: "text", text: "¿Qué necesitas?" });
    expect(complete).toHaveBeenCalledOnce();

    const unrelated = await interpretAssistantMessage("Pon una tarea para mañana", { complete }, {
      ...context,
      conversationHistory: [
        { role: "user", content: "Añade montar en bici para mañana" },
        { role: "assistant", content: "He añadido la tarea «Montar en bici»." },
      ],
    });
    expect(unrelated).toEqual({ type: "text", text: "¿Qué necesitas?" });
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it("envía solo el contexto reciente proporcionado por la conversación", async () => {
    const complete = vi.fn().mockResolvedValue({ type: "text", text: "¿A qué tarea te refieres?" });
    const history = [
      { role: "user" as const, content: "Añade estudiar inglés" },
      { role: "assistant" as const, content: "He añadido la tarea «Estudiar inglés»." },
    ];
    await interpretAssistantMessage("Ponla después de comer", { complete }, {
      providerTimestamp: new Date("2026-10-15T20:00:00.000Z"),
      timezone: "Europe/Madrid",
      conversationHistory: history,
    });

    expect(complete.mock.calls[0]?.[0].conversationHistory).toEqual(history);
  });

  it("instruye al modelo para aplicar una confirmación a una propuesta previa", async () => {
    const complete = vi.fn().mockResolvedValue({ type: "text", text: "Entendido." });
    await interpretAssistantMessage("Sí, programemos esa tarea", { complete }, {
      providerTimestamp: new Date("2026-10-17T12:09:00.000Z"),
      timezone: "Europe/Madrid",
      conversationHistory: [
        { role: "user", content: "¿Qué día cae 10/17/2026? Tengo comida familiar." },
        {
          role: "assistant",
          content: "¿Quieres que programemos una tarea para esa fecha? Si es así, la tarea se llama «comida familiar».",
        },
      ],
    });

    expect(complete.mock.calls[0]?.[0].system).toContain("confirma una propuesta previa");
    expect(complete.mock.calls[0]?.[0].conversationHistory).toHaveLength(2);
  });

  it("acota el historial enviado al modelo por número de mensajes y caracteres", async () => {
    const history = Array.from({ length: 10 }, (_, index) => ({
      role: index % 2 === 0 ? "user" as const : "assistant" as const,
      content: `${index}:` + "x".repeat(1_000),
      createdAt: new Date("2026-10-15T20:00:00.000Z"),
    }));
    const complete = vi.fn().mockResolvedValue({ type: "text", text: "¿Qué necesitas?" });
    await interpretAssistantMessage("Cuéntame más", { complete }, {
      providerTimestamp: new Date("2026-10-15T20:00:00.000Z"),
      timezone: "Europe/Madrid",
      conversationHistory: history,
    });

    const sentHistory = complete.mock.calls[0]?.[0].conversationHistory ?? [];
    expect(sentHistory.length).toBeLessThanOrEqual(8);
    expect(sentHistory.reduce((count: number, item: { content: string }) => count + item.content.length, 0))
      .toBeLessThanOrEqual(2_400);
    expect(sentHistory.at(-1)?.content.startsWith("9:")).toBe(true);
    expect(sentHistory.every((item: { role: string; content: string }) =>
      Object.keys(item).sort().join(",") === "content,role",
    )).toBe(true);
    expect(limitConversationHistory(history)).toEqual(sentHistory);
  });

  it("resuelve una referencia contextual a una tarea y convierte la hora local a UTC", async () => {
    const complete = vi.fn().mockResolvedValue({
      type: "tool_call",
      name: "update_task",
      input: { taskTitle: "Montar en bici", dueAt: "2026-10-16T08:00:00.000Z" },
    });
    const intent = await interpretAssistantMessage("Muévela a las diez", { complete }, {
      providerTimestamp: new Date("2026-10-15T20:00:00.000Z"),
      timezone: "Europe/Madrid",
      conversationHistory: [
        { role: "user", content: "Añade montar en bici para mañana" },
        { role: "assistant", content: "He añadido la tarea «Montar en bici»." },
      ],
      taskCandidates: [
        {
          title: "Montar en bici",
          dueAt: new Date("2026-10-16T07:00:00.000Z"),
          endAt: new Date("2026-10-16T09:00:00.000Z"),
          priority: "MEDIUM",
        },
        {
          title: "Llamar a Pedro",
          dueAt: new Date("2026-10-16T13:00:00.000Z"),
          endAt: null,
          priority: "HIGH",
        },
      ],
    });

    expect(intent).toEqual({
      type: "update_task",
      input: {
        taskTitle: "Montar en bici",
        dueAt: "2026-10-16T08:00:00.000Z",
      },
    });
    expect(complete).toHaveBeenCalledOnce();
    expect(needsTaskReferenceContext("Muévela a las diez")).toBe(true);
  });

  it("usa el título explícito al mover una tarea si hay varios candidatos", async () => {
    const complete = vi.fn().mockResolvedValue({
      type: "tool_call",
      name: "reschedule_task",
      input: { taskTitle: "Llamar a Pedro", dueAt: "2026-10-16T08:00:00.000Z" },
    });
    const intent = await interpretAssistantMessage("Mueve la tarea Llamar a Pedro a las diez", { complete }, {
      providerTimestamp: new Date("2026-10-15T20:00:00.000Z"),
      timezone: "Europe/Madrid",
      conversationHistory: [
        { role: "assistant", content: "He añadido la tarea «Montar en bici»." },
      ],
      taskCandidates: [
        { title: "Montar en bici", dueAt: new Date("2026-10-16T07:00:00.000Z"), priority: "MEDIUM" },
        { title: "Llamar a Pedro", dueAt: new Date("2026-10-16T13:00:00.000Z"), priority: "HIGH" },
      ],
    });

    expect(intent).toEqual({
      type: "reschedule_task",
      input: { taskTitle: "Llamar a Pedro", dueAt: "2026-10-16T08:00:00.000Z" },
    });
    expect(complete).toHaveBeenCalledOnce();
    expect(needsTaskReferenceContext("Mueve la tarea Llamar a Pedro a las diez")).toBe(true);
  });

  it("pide aclaración para referencias ambiguas o sin una tarea candidata", async () => {
    const complete = vi.fn()
      .mockResolvedValueOnce({
        type: "tool_call",
        name: "ask_clarification",
        input: { question: "¿Qué tarea quieres mover: «Montar en bici», «Llamar a Pedro»?" },
      })
      .mockResolvedValueOnce({
        type: "tool_call",
        name: "ask_clarification",
        input: { question: "No encuentro una tarea para mover. ¿Cuál es?" },
      });
    const ambiguous = await interpretAssistantMessage("Muévela a las diez", { complete }, {
      providerTimestamp: new Date("2026-10-15T20:00:00.000Z"),
      timezone: "Europe/Madrid",
      taskCandidates: [
        { title: "Montar en bici", dueAt: new Date("2026-10-16T07:00:00.000Z"), priority: "MEDIUM" },
        { title: "Llamar a Pedro", dueAt: new Date("2026-10-16T13:00:00.000Z"), priority: "HIGH" },
      ],
    });
    const missing = await interpretAssistantMessage("Muévela a las diez", { complete }, {
      providerTimestamp: new Date("2026-10-15T20:00:00.000Z"),
      timezone: "Europe/Madrid",
      taskCandidates: [],
    });

    expect(ambiguous).toEqual({
      type: "ask_clarification",
      input: { question: "¿Qué tarea quieres mover: «Montar en bici», «Llamar a Pedro»?" },
    });
    expect(missing).toMatchObject({ type: "ask_clarification" });
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it("pospone una tarea media hora conservando la duración del intervalo", async () => {
    const complete = vi.fn().mockResolvedValue({
      type: "tool_call",
      name: "update_task",
      input: {
        taskTitle: "Montar en bici",
        dueAt: "2026-10-16T07:30:00.000Z",
        endAt: "2026-10-16T09:30:00.000Z",
      },
    });
    const intent = await interpretAssistantMessage("Pospónla media hora", { complete }, {
      providerTimestamp: new Date("2026-10-15T20:00:00.000Z"),
      timezone: "Europe/Madrid",
      conversationHistory: [
        { role: "assistant", content: "He añadido la tarea «Montar en bici»." },
      ],
      taskCandidates: [{
        title: "Montar en bici",
        dueAt: new Date("2026-10-16T07:00:00.000Z"),
        endAt: new Date("2026-10-16T09:00:00.000Z"),
        priority: "MEDIUM",
      }],
    });

    expect(intent).toEqual({
      type: "update_task",
      input: {
        taskTitle: "Montar en bici",
        dueAt: "2026-10-16T07:30:00.000Z",
        endAt: "2026-10-16T09:30:00.000Z",
      },
    });
    expect(complete).toHaveBeenCalledOnce();
  });

  it("incluye tareas candidatas como datos limitados al interpretar una referencia compleja", async () => {
    const complete = vi.fn().mockResolvedValue({
      type: "tool_call",
      name: "ask_clarification",
      input: { question: "¿Qué cambio quieres hacer en esa tarea?" },
    });
    await interpretAssistantMessage("Ajusta esa tarea como te dije", { complete }, {
      providerTimestamp: new Date("2026-10-15T20:00:00.000Z"),
      timezone: "Europe/Madrid",
      taskCandidates: [{
        title: "Montar en bici",
        dueAt: new Date("2026-10-16T07:00:00.000Z"),
        endAt: new Date("2026-10-16T09:00:00.000Z"),
        priority: "MEDIUM",
      }],
    });

    expect(complete.mock.calls[0]?.[0].system).toContain('"title":"Montar en bici"');
    expect(complete.mock.calls[0]?.[0].tools.map((tool: AssistantToolDefinition) => tool.name))
      .toContain("list_projects");
  });

  it("expone al modelo el catálogo completo sin clasificar el mensaje por palabras clave", async () => {
    const complete = vi.fn().mockResolvedValue({ type: "text", text: "Claro, cuéntame." });
    await interpretAssistantMessage("Ayúdame con esto", { complete });

    const providedTools = complete.mock.calls[0]?.[0].tools ?? [];
    expect(providedTools.map((tool: AssistantToolDefinition) => tool.name))
      .toEqual(expect.arrayContaining(["create_habit", "list_habits", "create_project", "list_projects"]));
    expect(providedTools).toHaveLength(assistantTools.length - 1);
  });

  it("crea un hábito recurrente solo cuando la petición nombra claramente un hábito", async () => {
    const complete = vi.fn().mockResolvedValue({
      type: "tool_call",
      name: "create_habit",
      input: { name: "Montar en bici", frequency: "cada sábado" },
    });
    const intent = await interpretAssistantMessage(
      "Crea un hábito de montar en bici cada sábado",
      { complete },
    );

    expect(intent).toEqual({
      type: "create_habit",
      input: { name: "Montar en bici", frequency: "cada sábado" },
    });
    expect(complete.mock.calls[0]?.[0].tools.map((tool: AssistantToolDefinition) => tool.name))
      .toContain("create_habit");
    expect(complete.mock.calls[0]?.[0].tools.map((tool: AssistantToolDefinition) => tool.name))
      .toContain("create_task");
  });

  it("ejecuta la herramienta de creación con el userId autenticado", async () => {
    const task = { id: "task-1", title: "Llamar a Pedro" };
    const tx = {
      task: { create: vi.fn().mockResolvedValue(task) },
    } as unknown as Prisma.TransactionClient;

    const result = await executeAssistantIntent(tx, "user-1", {
      type: "create_task",
      input: { title: "Llamar a Pedro", priority: "HIGH" },
    });

    expect(tx.task.create).toHaveBeenCalledWith({
      data: {
        userId: "user-1",
        title: "Llamar a Pedro",
        description: undefined,
        priority: "HIGH",
        dueAt: undefined,
        endAt: undefined,
        estimatedDuration: undefined,
      },
    });
    expect(result.response).toContain("Llamar a Pedro");
    expect(result.createdTask).toEqual(task);
  });

  it("consulta tareas de hoy dentro del timezone y userId autenticados", async () => {
    const tx = {
      task: { findMany: vi.fn().mockResolvedValue([{ title: "Reunión", dueAt: new Date("2026-06-01T08:00:00Z") }]) },
      user: { findUnique: vi.fn().mockResolvedValue({ timezone: "Europe/Madrid" }) },
    } as unknown as Prisma.TransactionClient;

    const result = await executeAssistantIntent(
      tx,
      "user-1",
      { type: "list_today_tasks", input: {} },
      new Date("2026-06-01T08:00:00Z"),
    );

    expect(tx.task.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: "user-1",
          status: { in: ["TODO", "IN_PROGRESS"] },
          dueAt: { gte: new Date("2026-05-31T22:00:00.000Z"), lt: new Date("2026-06-01T22:00:00.000Z") },
        }),
      }),
    );
    expect(result.response).toContain("Reunión");
  });

  it("distingue una consulta vacía de un error de base de datos", async () => {
    const noTasksTx = {
      user: { findUnique: vi.fn().mockResolvedValue({ timezone: "Europe/Madrid" }) },
      task: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as Prisma.TransactionClient;
    const emptyResult = await executeAssistantIntent(
      noTasksTx,
      "user-1",
      { type: "list_today_tasks", input: {} },
      new Date("2026-06-01T08:00:00Z"),
    );
    expect(emptyResult.response).toBe("No tienes tareas pendientes.");

    const failingTx = {
      user: { findUnique: vi.fn().mockResolvedValue({ timezone: "Europe/Madrid" }) },
      task: { findMany: vi.fn().mockRejectedValue(new Error("database unavailable")) },
    } as unknown as Prisma.TransactionClient;
    await expect(executeAssistantIntent(
      failingTx,
      "user-1",
      { type: "list_today_tasks", input: {} },
      new Date("2026-06-01T08:00:00Z"),
    )).rejects.toThrow("database unavailable");
  });

  it("consulta y devuelve hábitos reales del usuario, no proyectos", async () => {
    const tx = {
      user: { findUnique: vi.fn().mockResolvedValue({ timezone: "Europe/Madrid" }) },
      habit: {
        findMany: vi.fn().mockResolvedValue([
          { name: "Leer", frequency: "daily", target: 1, unit: "sesión", preferredTime: "21:00" },
        ]),
      },
      project: { findMany: vi.fn().mockResolvedValue([{ name: "Wrong entity" }]) },
    } as unknown as Prisma.TransactionClient;

    const result = await executeAssistantIntent(tx, "user-1", {
      type: "list_habits",
      input: {},
    });

    expect(tx.habit.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "user-1", active: true },
    }));
    expect(result.response).toContain("Leer");
    expect(result.response).not.toContain("Wrong entity");
    expect(tx.project.findMany).not.toHaveBeenCalled();
  });

  it("rechaza argumentos de herramienta inválidos y herramientas desconocidas", async () => {
    const provider: LLMProvider = {
      complete: vi.fn().mockResolvedValue({
        type: "tool_call",
        name: "create_task",
        input: { title: "" },
      }),
    };
    await expect(interpretAssistantMessage("Registra algo como una tarea", provider)).rejects.toThrow();

    const unknownTool: LLMProvider = {
      complete: vi.fn().mockResolvedValue({
        type: "tool_call",
        name: "delete_everything",
        input: {},
      }),
    };
    await expect(interpretAssistantMessage("borra todo", unknownTool)).rejects.toThrow(/unsupported tool/);

    const injectedIdentity: LLMProvider = {
      complete: vi.fn().mockResolvedValue({
        type: "tool_call",
        name: "create_task",
        input: { title: "Tarea", userId: "user-victim" },
      }),
    };
    await expect(interpretAssistantMessage("¿Puedes crear una tarea?", injectedIdentity)).rejects.toThrow();
  });

  it("scopea la búsqueda de tareas al usuario autenticado", async () => {
    const tx = {
      user: { findUnique: vi.fn().mockResolvedValue({ timezone: "Europe/Madrid" }) },
      task: { findMany: vi.fn().mockResolvedValue([]), update: vi.fn() },
    } as unknown as Prisma.TransactionClient;

    const result = await executeAssistantIntent(tx, "user-1", {
      type: "complete_task",
      input: { taskTitle: "Tarea ajena" },
    });

    expect(tx.task.findMany).toHaveBeenCalledWith({
      where: { userId: "user-1", title: "Tarea ajena", status: { not: "ARCHIVED" } },
      take: 2,
      select: { id: true, title: true },
    });
    expect(result.response).toContain("No encuentro");
    expect(tx.task.update).not.toHaveBeenCalled();
  });

  it("exige confirmación explícita antes de borrar una tarea", async () => {
    const tx = {
      user: { findUnique: vi.fn().mockResolvedValue({ timezone: "Europe/Madrid" }) },
      task: {
        findMany: vi.fn().mockResolvedValue([{ id: "task-1", title: "Llamar a Pedro" }]),
        findUnique: vi.fn().mockResolvedValue({ id: "task-1", userId: "user-1", title: "Llamar a Pedro" }),
        delete: vi.fn(),
      },
    } as unknown as Prisma.TransactionClient;
    const intent = { type: "delete_task" as const, input: { taskTitle: "Llamar a Pedro" } };

    const prompt = await executeAssistantIntent(tx, "user-1", intent, new Date(), "Borra Llamar a Pedro");
    expect(prompt.response).toContain("responde");
    expect(tx.task.delete).not.toHaveBeenCalled();

    await executeAssistantIntent(tx, "user-1", intent, new Date(), "Confirmo eliminar Llamar a Pedro");
    expect(tx.task.delete).toHaveBeenCalledWith({ where: { id: "task-1" } });
  });
});
