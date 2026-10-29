import Fastify from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorHandler } from "@/shared/middleware/error-handler.js";

const mocks = vi.hoisted(() => ({
  conversationFindUnique: vi.fn(),
  messageFindFirst: vi.fn(),
  messageFindMany: vi.fn(),
  messageCreate: vi.fn(),
  taskFindMany: vi.fn(),
  taskCount: vi.fn(),
  habitFindMany: vi.fn(),
  habitLogFindMany: vi.fn(),
  projectFindMany: vi.fn(),
  calendarFindMany: vi.fn(),
  availabilityFindMany: vi.fn(),
  preferenceFindMany: vi.fn(),
  financeTransactionFindMany: vi.fn(),
  financeBudgetFindMany: vi.fn(),
  preferenceUpsert: vi.fn(),
  preferenceDeleteMany: vi.fn(),
  pendingFindUnique: vi.fn(),
  pendingCreate: vi.fn(),
  pendingUpdateMany: vi.fn(),
  pendingDeleteMany: vi.fn(),
  userFindUnique: vi.fn(),
  transaction: vi.fn(),
  interpret: vi.fn(),
  continue: vi.fn(),
  execute: vi.fn(),
}));
const conversationId = "e6a28aa1-d6bd-4b3f-8c0f-6a9ac15f37cb";

vi.mock("@/config/env.js", () => ({
  env: {
    JWT_ACCESS_SECRET: "test-access-secret-for-assistant-route",
    JWT_ACCESS_TTL: "15m",
    ASSISTANT_MAX_PLAN_STEPS: 5,
    ASSISTANT_MAX_ITERATIONS: 3,
    ASSISTANT_MAX_MODEL_CALLS: 4,
    ASSISTANT_MAX_TOOL_CALLS: 5,
    ASSISTANT_MAX_TURN_MS: 45_000,
  },
  isProduction: false,
}));
vi.mock("@/shared/database/prisma.js", () => ({
  prisma: {
    conversation: { findUnique: mocks.conversationFindUnique },
    message: { findFirst: mocks.messageFindFirst, findMany: mocks.messageFindMany },
    task: { findMany: mocks.taskFindMany, count: mocks.taskCount },
    habit: { findMany: mocks.habitFindMany },
    habitLog: { findMany: mocks.habitLogFindMany },
    project: { findMany: mocks.projectFindMany },
    calendar: { findMany: mocks.calendarFindMany },
    availabilityRule: { findMany: mocks.availabilityFindMany },
    userPreference: {
      findMany: mocks.preferenceFindMany,
      upsert: mocks.preferenceUpsert,
      deleteMany: mocks.preferenceDeleteMany,
    },
    financeTransaction: { findMany: mocks.financeTransactionFindMany },
    financeBudget: { findMany: mocks.financeBudgetFindMany },
    assistantPendingOperation: {
      findUnique: mocks.pendingFindUnique,
      deleteMany: mocks.pendingDeleteMany,
    },
    user: { findUnique: mocks.userFindUnique },
    $transaction: mocks.transaction,
  },
}));
vi.mock("@/shared/logging/logger.js", () => ({
  logger: { info: vi.fn(), error: vi.fn() },
}));
vi.mock("./assistant.service.js", () => ({
  interpretAssistantMessage: mocks.interpret,
  continueAssistantTurn: mocks.continue,
  executeAndVerifyAssistantIntent: mocks.execute,
  executeAssistantIntent: mocks.execute,
}));

import { signAccessToken } from "@/modules/auth/jwt.js";
import { assistantRoutes } from "./assistant.routes.js";

async function buildTestApp() {
  const app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  await app.register(assistantRoutes, { prefix: "/api/assistant" });
  return app;
}

function auth(userId = "user-1") {
  return { authorization: `Bearer ${signAccessToken(userId)}` };
}

describe("web assistant routes", () => {
  afterEach(() => {
    vi.clearAllMocks();
    mocks.conversationFindUnique.mockResolvedValue({ id: conversationId, userId: "user-1", channel: "web" });
    mocks.messageFindFirst.mockResolvedValue(null);
    mocks.messageFindMany.mockResolvedValue([]);
    mocks.messageCreate.mockResolvedValue({});
    mocks.taskFindMany.mockResolvedValue([]);
    mocks.taskCount.mockResolvedValue(0);
    mocks.habitFindMany.mockResolvedValue([]);
    mocks.habitLogFindMany.mockResolvedValue([]);
    mocks.projectFindMany.mockResolvedValue([]);
    mocks.calendarFindMany.mockResolvedValue([]);
    mocks.availabilityFindMany.mockResolvedValue([]);
    mocks.preferenceFindMany.mockResolvedValue([]);
    mocks.financeTransactionFindMany.mockResolvedValue([]);
    mocks.financeBudgetFindMany.mockResolvedValue([]);
    mocks.preferenceUpsert.mockResolvedValue({
      key: "assistant.response_style",
      value: "concise",
      updatedAt: new Date("2026-10-22T10:00:00Z"),
    });
    mocks.preferenceDeleteMany.mockResolvedValue({ count: 1 });
    mocks.pendingFindUnique.mockResolvedValue(null);
    mocks.pendingCreate.mockResolvedValue({});
    mocks.pendingUpdateMany.mockResolvedValue({ count: 1 });
    mocks.pendingDeleteMany.mockResolvedValue({ count: 1 });
    mocks.userFindUnique.mockResolvedValue({ timezone: "UTC" });
    mocks.transaction.mockImplementation((callback) => callback({
      conversation: { create: vi.fn().mockResolvedValue({ id: conversationId }) },
      message: { create: mocks.messageCreate },
      assistantPendingOperation: {
        create: mocks.pendingCreate,
        updateMany: mocks.pendingUpdateMany,
        deleteMany: mocks.pendingDeleteMany,
      },
    }));
    mocks.interpret.mockResolvedValue({ type: "list_today_tasks", input: {} });
    mocks.execute.mockResolvedValue({ response: "No tienes tareas para hoy.", events: [] });
    mocks.continue.mockImplementation(async (_message, intent, _context, execute) => {
      const result = await execute(intent);
      return {
        ...result,
        intent,
        finalIntent: intent,
        events: result.events ?? [],
        modelCalls: 1,
        toolCalls: 1,
        iterations: 0,
      };
    });
  });

  it("requires an authenticated user to send messages", async () => {
    const app = await buildTestApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/assistant/message",
      payload: { message: "¿Qué tengo hoy?", requestId: "ba4cdb9d-4046-4dde-9c8f-6b45178758a2" },
    });

    expect(response.statusCode).toBe(401);
    expect(mocks.transaction).not.toHaveBeenCalled();
    await app.close();
  });

  it("lists and updates only allowlisted preferences for the authenticated user", async () => {
    mocks.preferenceFindMany.mockResolvedValue([{
      key: "assistant.response_style",
      value: "concise",
      updatedAt: new Date("2026-10-22T10:00:00Z"),
    }]);
    const app = await buildTestApp();

    const listed = await app.inject({
      method: "GET",
      url: "/api/assistant/preferences",
      headers: auth(),
    });
    const updated = await app.inject({
      method: "PUT",
      url: "/api/assistant/preferences",
      headers: auth(),
      payload: { key: "assistant.response_style", value: "concise" },
    });

    expect(listed.statusCode).toBe(200);
    expect(listed.json().data[0]).toMatchObject({ key: "assistant.response_style", value: "concise" });
    expect(mocks.preferenceFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "user-1", key: { in: expect.arrayContaining(["assistant.response_style"]) } },
    }));
    expect(updated.statusCode).toBe(200);
    expect(mocks.preferenceUpsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId_key: { userId: "user-1", key: "assistant.response_style" } },
      create: { userId: "user-1", key: "assistant.response_style", value: "concise" },
      update: { value: "concise" },
    }));
    await app.close();
  });

  it("rejects invalid preference values and deletes a preference only for the authenticated user", async () => {
    const app = await buildTestApp();
    const invalid = await app.inject({
      method: "PUT",
      url: "/api/assistant/preferences",
      headers: auth(),
      payload: { key: "assistant.prefers_morning_work", value: "yes" },
    });
    const deleted = await app.inject({
      method: "DELETE",
      url: "/api/assistant/preferences/assistant.response_style",
      headers: auth(),
    });

    expect(invalid.statusCode).toBe(422);
    expect(invalid.json().error.code).toBe("VALIDATION_ERROR");
    expect(mocks.preferenceUpsert).not.toHaveBeenCalled();
    expect(deleted.statusCode).toBe(204);
    expect(mocks.preferenceDeleteMany).toHaveBeenCalledWith({
      where: { userId: "user-1", key: "assistant.response_style" },
    });
    await app.close();
  });

  it("returns an on-demand recommendation derived from the user's persisted tasks", async () => {
    mocks.taskFindMany
      .mockResolvedValueOnce([{
        title: "Preparar entrega",
        dueAt: null,
        priority: "HIGH",
      }])
      .mockResolvedValueOnce([]);
    const app = await buildTestApp();

    const response = await app.inject({
      method: "GET",
      url: "/api/assistant/recommendation",
      headers: auth(),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.recommendation).toMatchObject({
      kind: "high_priority_task",
      title: "Preparar entrega",
      source: "persisted",
    });
    expect(mocks.taskFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: "user-1" }),
    }));
    await app.close();
  });

  it("persists the authenticated conversation and returns a prior response for an idempotent retry", async () => {
    const app = await buildTestApp();
    const payload = { message: "¿Qué tengo hoy?", requestId: "ba4cdb9d-4046-4dde-9c8f-6b45178758a2" };
    const first = await app.inject({
      method: "POST",
      url: "/api/assistant/message",
      headers: auth(),
      payload,
    });

    expect(first.statusCode).toBe(200);
    expect(first.json().data).toEqual({
      conversationId,
      response: "No tienes tareas para hoy.",
    });
    expect(mocks.messageCreate).toHaveBeenCalledTimes(2);
    expect(mocks.messageCreate.mock.calls.map(([call]) => call.data.userId)).toEqual(["user-1", "user-1"]);
    expect(mocks.continue.mock.calls[0]?.[2].personalContext).toMatchObject({
      user: { timezone: "UTC" },
      todayTasks: [],
    });

    mocks.messageFindFirst.mockImplementation(({ where }) =>
      where.externalMessageId.endsWith(":user")
        ? Promise.resolve({ conversationId })
        : Promise.resolve({ content: "No tienes tareas para hoy." }),
    );
    const retry = await app.inject({
      method: "POST",
      url: "/api/assistant/message",
      headers: auth(),
      payload,
    });

    expect(retry.statusCode).toBe(200);
    expect(retry.json().data.response).toBe("No tienes tareas para hoy.");
    expect(mocks.execute).toHaveBeenCalledOnce();
    await app.close();
  });

  it("does not return another user's conversation history", async () => {
    mocks.conversationFindUnique.mockResolvedValue({ id: conversationId, userId: "user-2", channel: "web" });
    const app = await buildTestApp();
    const response = await app.inject({
      method: "GET",
      url: `/api/assistant/conversation/${conversationId}/messages`,
      headers: auth("user-1"),
    });

    expect(response.statusCode).toBe(403);
    expect(mocks.messageFindMany).not.toHaveBeenCalled();
    await app.close();
  });

  it("loads only the authenticated user's open tasks for a contextual reference", async () => {
    const candidates = [{ title: "Montar en bici", dueAt: new Date("2026-10-16T07:00:00.000Z"), priority: "MEDIUM" }];
    mocks.taskFindMany.mockResolvedValue(candidates);
    const app = await buildTestApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/assistant/message",
      headers: auth(),
      payload: {
        message: "Muévela a las diez",
        requestId: "e0bcf17f-90f1-43c1-a77d-680850bf1f43",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(mocks.taskFindMany).toHaveBeenCalledWith({
      where: { userId: "user-1", status: { in: ["TODO", "IN_PROGRESS"] } },
      orderBy: { updatedAt: "desc" },
      take: 10,
      select: { title: true, dueAt: true, endAt: true, priority: true },
    });
    expect(mocks.interpret.mock.calls[0]?.[2].taskCandidates).toEqual(candidates);
    await app.close();
  });

  it("retains financial context for a short follow-up in the same conversation", async () => {
    mocks.messageFindMany.mockResolvedValue([{
      role: "user",
      content: "¿Cuánto ha subido el gasto en Alimentación?",
      createdAt: new Date("2026-10-20T10:00:00.000Z"),
    }]);
    const app = await buildTestApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/assistant/message",
      headers: auth(),
      payload: {
        message: "¿Y por cuánto?",
        conversationId,
        requestId: "d8509a68-b1ac-42de-a497-e67a0a7860cf",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(mocks.financeTransactionFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: "user-1" }),
    }));
    expect(mocks.continue.mock.calls[0]?.[2].personalContext.finance).toMatchObject({
      available: false,
      note: "No hay movimientos financieros importados.",
    });
    await app.close();
  });

  it("returns an error if contextual task retrieval fails instead of implying no task exists", async () => {
    mocks.taskFindMany.mockRejectedValue(new Error("database unavailable"));
    const app = await buildTestApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/assistant/message",
      headers: auth(),
      payload: {
        message: "Muévela a las diez",
        requestId: "33be43fc-b6d7-4bce-86c6-9a50b9904b42",
      },
    });

    expect(response.statusCode).toBe(500);
    expect(mocks.interpret).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
    await app.close();
  });

  it("persists a clarification draft and resumes it from the same authenticated web conversation", async () => {
    const draft = {
      kind: "recurring_task",
      startDate: "2026-10-19",
      recurrenceWeeks: 4,
      weekdays: ["MO", "TU", "WE", "TH"],
      startTime: "16:00",
      endTime: "21:00",
      timezone: "Europe/Madrid",
    };
    mocks.userFindUnique.mockResolvedValue({ timezone: "Europe/Madrid" });
    mocks.interpret
      .mockResolvedValueOnce({
        type: "ask_clarification",
        input: { question: "¿Qué nombre quieres dar a la tarea recurrente?", draft },
      })
      .mockResolvedValueOnce({
        type: "create_recurring_task",
        input: { ...draft, title: "Curso LPIC-1" },
      });
    const app = await buildTestApp();
    const first = await app.inject({
      method: "POST",
      url: "/api/assistant/message",
      headers: auth(),
      payload: {
        message: "Quiero una tarea recurrente",
        conversationId,
        requestId: "ba4cdb9d-4046-4dde-9c8f-6b45178758a2",
      },
    });
    expect(first.statusCode).toBe(200);
    expect(mocks.pendingCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ userId: "user-1", conversationKey: `web:${conversationId}`, operation: draft }),
    }));

    mocks.pendingFindUnique.mockResolvedValueOnce({
      id: "pending-1",
      operation: draft,
      version: 0,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const second = await app.inject({
      method: "POST",
      url: "/api/assistant/message",
      headers: auth(),
      payload: {
        message: "Curso LPIC-1",
        conversationId,
        requestId: "e0bcf17f-90f1-43c1-a77d-680850bf1f43",
      },
    });
    expect(second.statusCode).toBe(200);
    expect(mocks.interpret.mock.calls[1]?.[2].pendingOperation).toEqual({ operation: draft, version: 0 });
    expect(mocks.pendingDeleteMany).toHaveBeenCalledWith({
      where: { userId: "user-1", conversationKey: `web:${conversationId}`, version: 0 },
    });
    expect(second.json().data.response).toBe("No tienes tareas para hoy.");
    await app.close();
  });
});
