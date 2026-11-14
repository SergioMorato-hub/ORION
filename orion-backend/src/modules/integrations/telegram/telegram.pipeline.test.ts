import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";

const mocks = vi.hoisted(() => {
  const tx = {
    inboundMessage: { findUnique: vi.fn(), update: vi.fn() },
    outboundMessage: { create: vi.fn(), findFirst: vi.fn() },
    task: { create: vi.fn(), findMany: vi.fn() },
    project: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn() },
    habit: { findMany: vi.fn(), findFirst: vi.fn() },
    habitLog: { findFirst: vi.fn() },
    recurringRule: { create: vi.fn() },
    user: { findUnique: vi.fn() },
    assistantPendingOperation: { create: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  };
  return {
    tx,
    taskRecords: new Map<string, Record<string, unknown>>(),
    prisma: {
      $transaction: vi.fn(),
      externalAccount: { findUnique: vi.fn(), create: vi.fn() },
      inboundMessage: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
      outboundMessage: { findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
      user: { findUnique: vi.fn() },
      assistantPendingOperation: { findUnique: vi.fn(), deleteMany: vi.fn() },
      task: { findMany: vi.fn(), count: vi.fn() },
      habit: { findMany: vi.fn() },
      habitLog: { findMany: vi.fn() },
      project: { findMany: vi.fn() },
      calendar: { findMany: vi.fn() },
      availabilityRule: { findMany: vi.fn() },
      userPreference: { findMany: vi.fn() },
    },
    enqueue: vi.fn(),
    emit: vi.fn(),
    complete: vi.fn(),
    redis: { eval: vi.fn() },
  };
});

it("ignora usuarios no permitidos sin guardar ni encolar el contenido", async () => {
  mocks.prisma.inboundMessage.create.mockResolvedValue({
    ...inbound,
    userId: null,
    content: null,
    status: "IGNORED",
  });

  await ingestTelegramUpdate(
    {
      update_id: 20,
      message: {
        message_id: 21,
        text: "Mensaje privado que no debe guardarse",
        from: { id: 999 },
        chat: { id: 999, type: "private" },
      },
    },
    ["456"],
  );

  expect(mocks.prisma.externalAccount.findUnique).toHaveBeenCalledWith({
    where: { provider_providerUserId: { provider: "telegram", providerUserId: "999" } },
  });
  expect(mocks.prisma.inboundMessage.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      userId: null,
      content: null,
      status: "IGNORED",
      rawPayload: {
        update_id: 20,
        message: {
          message_id: 21,
          from: { id: 999 },
          chat: { id: 999, type: "private" },
        },
      },
    }),
  });
  expect(mocks.enqueue).not.toHaveBeenCalled();
});

vi.mock("@/config/env.js", () => ({
  env: {
    TELEGRAM_BOT_TOKEN: "test-bot-token",
    TELEGRAM_MODE: "polling",
    TELEGRAM_ALLOWED_USER_IDS: ["456"],
    LLM_PROVIDER: "ollama",
    ASSISTANT_MAX_PLAN_STEPS: 5,
    ASSISTANT_MAX_ITERATIONS: 3,
    ASSISTANT_MAX_MODEL_CALLS: 4,
    ASSISTANT_MAX_TOOL_CALLS: 5,
    ASSISTANT_MAX_TURN_MS: 45_000,
  },
}));
vi.mock("@/shared/database/prisma.js", () => ({ prisma: mocks.prisma }));
vi.mock("@/shared/database/redis.js", () => ({ redisConnection: mocks.redis }));
vi.mock("@/shared/events/event-bus.js", () => ({ eventBus: { emit: mocks.emit } }));
vi.mock("@/shared/logging/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("./telegram.queue.js", () => ({ enqueueTelegramInbound: mocks.enqueue }));
vi.mock("@/modules/assistant/provider-factory.js", () => ({
  createLLMProvider: () => ({ complete: mocks.complete }),
}));

import { ingestTelegramUpdate, processTelegramInbound, recoverTelegramQueue } from "./telegram.service.js";

const inbound = {
  id: "inbound-1",
  provider: "telegram",
  externalMessageId: "123:7",
  externalConversationId: "123",
  externalUserId: "456",
  userId: "user-1",
  content: "Añade llamar a Pedro",
  status: "PENDING",
  retryCount: 0,
  providerTimestamp: new Date("2026-10-15T20:00:00.000Z"),
  receivedAt: new Date("2026-10-15T20:01:00.000Z"),
};

const outbound = {
  id: "outbound-1",
  userId: "user-1",
  channel: "telegram",
  content: "He añadido la tarea «Llamar a Pedro».",
  relatedInboundMessageId: "inbound-1",
  status: "PENDING",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prisma.$transaction.mockImplementation((callback) => callback(mocks.tx));
  mocks.prisma.inboundMessage.findUnique.mockResolvedValue(inbound);
  mocks.prisma.inboundMessage.updateMany.mockResolvedValue({ count: 1 });
  mocks.prisma.inboundMessage.findMany.mockResolvedValue([]);
  mocks.prisma.outboundMessage.findMany.mockResolvedValue([]);
  mocks.tx.inboundMessage.findUnique.mockResolvedValue({ ...inbound, status: "PROCESSING" });
  mocks.tx.inboundMessage.update.mockResolvedValue({});
  mocks.tx.user.findUnique.mockResolvedValue({ timezone: "Europe/Madrid" });
  mocks.taskRecords.clear();
  mocks.tx.task.create.mockImplementation(({ data }) => {
    const id = `task-${mocks.tx.task.create.mock.calls.length}`;
    const task = { id, status: "TODO", dueAt: null, endAt: null, priority: "MEDIUM", ...data };
    mocks.taskRecords.set(id, task);
    return Promise.resolve(task);
  });
  mocks.tx.task.findMany.mockImplementation(({ where }: { where?: { id?: { in?: string[] } } }) =>
    Promise.resolve((where?.id?.in ?? [])
      .map((id: string) => mocks.taskRecords.get(id))
      .filter((task: Record<string, unknown> | undefined): task is Record<string, unknown> => task !== undefined)),
  );
  mocks.tx.project.create.mockImplementation(({ data }) =>
    Promise.resolve({ id: "project-1", ...data }),
  );
  mocks.tx.project.findFirst.mockImplementation(({ where }) =>
    Promise.resolve(where.id === "project-1" ? { id: "project-1", name: "Proyecto de prioridades" } : null),
  );
  mocks.tx.habit.findMany.mockResolvedValue([]);
  mocks.tx.recurringRule.create.mockResolvedValue({ id: "rule-1" });
  mocks.tx.outboundMessage.create.mockResolvedValue(outbound);
  mocks.prisma.outboundMessage.findUnique.mockResolvedValue(outbound);
  mocks.prisma.outboundMessage.update.mockResolvedValue({});
  mocks.prisma.outboundMessage.updateMany.mockResolvedValue({ count: 1 });
  mocks.prisma.user.findUnique.mockResolvedValue({ timezone: "Europe/Madrid" });
  mocks.prisma.task.findMany.mockResolvedValue([]);
  mocks.prisma.task.count.mockResolvedValue(0);
  mocks.prisma.habit.findMany.mockResolvedValue([]);
  mocks.prisma.habitLog.findMany.mockResolvedValue([]);
  mocks.prisma.project.findMany.mockResolvedValue([]);
  mocks.prisma.calendar.findMany.mockResolvedValue([]);
  mocks.prisma.availabilityRule.findMany.mockResolvedValue([]);
  mocks.prisma.userPreference.findMany.mockResolvedValue([]);
  mocks.prisma.assistantPendingOperation.findUnique.mockResolvedValue(null);
  mocks.prisma.assistantPendingOperation.deleteMany.mockResolvedValue({ count: 1 });
  mocks.tx.assistantPendingOperation.create.mockResolvedValue({});
  mocks.tx.assistantPendingOperation.updateMany.mockResolvedValue({ count: 1 });
  mocks.tx.assistantPendingOperation.deleteMany.mockResolvedValue({ count: 1 });
  mocks.complete.mockReset();
  mocks.complete.mockResolvedValue({
    type: "tool_call",
    name: "create_task",
    input: { title: "Llamar a Pedro", priority: "HIGH" },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Telegram assistant pipeline", () => {
  it("ingiere un mensaje, crea una tarea en la cuenta vinculada y envía una respuesta", async () => {
    mocks.prisma.externalAccount.findUnique.mockResolvedValue({ userId: "user-1" });
    mocks.prisma.inboundMessage.create.mockResolvedValue(inbound);

    await ingestTelegramUpdate({
      update_id: 10,
      message: {
        message_id: 7,
        date: 1_760_000_000,
        text: "Añade llamar a Pedro",
        from: { id: 456 },
        chat: { id: 123, type: "private" },
      },
    });
    await processTelegramInbound(inbound.id);

    expect(mocks.enqueue).toHaveBeenCalledWith(inbound.id, 0);
    expect(mocks.tx.task.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userId: "user-1", title: "Llamar a Pedro" }),
      }),
    );
    expect(mocks.tx.outboundMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: "user-1",
        channel: "telegram",
        relatedInboundMessageId: inbound.id,
      }),
    });
    expect(mocks.prisma.inboundMessage.update).not.toHaveBeenCalled();
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "https://api.telegram.org/bottest-bot-token/sendMessage",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ chat_id: "123", text: outbound.content }),
      }),
    );
    expect(mocks.prisma.outboundMessage.update).toHaveBeenCalledWith({
      where: { id: outbound.id },
      data: { status: "SENT", lastError: null },
    });
    expect(mocks.emit).toHaveBeenCalledWith("task.created", "user-1", {
      taskId: "task-1",
      title: "Llamar a Pedro",
    });
  });

  it("usa el resultado real de Telegram para continuar una petición compuesta de solo lectura", async () => {
    mocks.prisma.inboundMessage.findUnique.mockResolvedValue({
      ...inbound,
      content: "Consulta mis tareas pendientes y mis hábitos",
    });
    mocks.complete
      .mockResolvedValueOnce({
        type: "tool_call",
        name: "list_tasks",
        input: {},
      })
      .mockImplementationOnce(async (params) => {
        expect(params.userMessage).toContain('"status":"succeeded"');
        return {
          type: "tool_call",
          name: "list_habits",
          input: {},
        };
      })
      .mockResolvedValueOnce({ type: "text", text: "He consultado también tus hábitos." });

    await processTelegramInbound(inbound.id);

    expect(mocks.tx.project.create).not.toHaveBeenCalled();
    expect(mocks.tx.habit.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "user-1", active: true },
    }));
    expect(mocks.tx.outboundMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        content: expect.stringContaining("He consultado también tus hábitos"),
      }),
    });
  });

  it("continues and executes a recurring-task draft across Telegram turns", async () => {
    const firstInbound = {
      ...inbound,
      content: "Quiero una tarea recurrente durante 4 semanas desde mañana, de lunes a jueves, de 16:00 a 21:00",
    };
    const secondInbound = {
      ...inbound,
      id: "inbound-2",
      externalMessageId: "123:8",
      content: "Curso LPIC-1",
      providerTimestamp: new Date("2026-10-15T20:02:00.000Z"),
    };
    const draft = {
      kind: "recurring_task",
      startDate: "2026-10-16",
      recurrenceWeeks: 4,
      weekdays: ["MO", "TU", "WE", "TH"],
      startTime: "16:00",
      endTime: "21:00",
      timezone: "Europe/Madrid",
    };
    mocks.prisma.inboundMessage.findUnique
      .mockResolvedValueOnce(firstInbound)
      .mockResolvedValueOnce(secondInbound);
    mocks.tx.inboundMessage.findUnique.mockImplementation(({ where }) =>
      Promise.resolve({ ...inbound, id: where.id, status: "PROCESSING" }),
    );
    mocks.prisma.assistantPendingOperation.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: "pending-1",
        operation: draft,
        version: 0,
        expiresAt: new Date(Date.now() + 60_000),
      });
    mocks.complete
      .mockResolvedValueOnce({
        type: "tool_call",
        name: "ask_clarification",
        input: {
          question: "¿Qué título quieres para esta tarea recurrente?",
          draft,
        },
      })
      .mockImplementationOnce(async (params) => {
        expect(params.system).toContain('"kind":"recurring_task"');
        return {
          type: "tool_call",
          name: "create_recurring_task",
          input: {
            title: "Curso LPIC-1",
            startDate: draft.startDate,
            recurrenceWeeks: draft.recurrenceWeeks,
            weekdays: draft.weekdays,
            startTime: draft.startTime,
            endTime: draft.endTime,
            timezone: draft.timezone,
          },
        };
      });

    await processTelegramInbound(firstInbound.id);
    expect(mocks.tx.assistantPendingOperation.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        userId: "user-1",
        conversationKey: "telegram:123",
        operation: draft,
      }),
    }));

    await processTelegramInbound(secondInbound.id);
    expect(mocks.tx.task.create).toHaveBeenCalledTimes(16);
    expect(mocks.tx.assistantPendingOperation.deleteMany).toHaveBeenCalledWith({
      where: { userId: "user-1", conversationKey: "telegram:123", version: 0 },
    });
    expect(mocks.tx.outboundMessage.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        content: expect.stringContaining("16 ocurrencias"),
        relatedInboundMessageId: secondInbound.id,
      }),
    });
  });

  it("envía al modelo el historial de Telegram en orden cronológico y sin metadatos internos", async () => {
    mocks.prisma.inboundMessage.findUnique.mockResolvedValue({
      ...inbound,
      content: "Cuéntame sobre lo anterior",
    });
    const oldInbound = [
      {
        id: "prior-2",
        content: "¿Y mañana?",
        receivedAt: new Date("2026-10-15T19:57:00.000Z"),
      },
      {
        id: "prior-1",
        content: "Añade montar en bici",
        receivedAt: new Date("2026-10-15T19:55:00.000Z"),
      },
    ];
    mocks.prisma.inboundMessage.findMany.mockResolvedValue(oldInbound);
    mocks.prisma.outboundMessage.findMany.mockResolvedValue([
      {
        relatedInboundMessageId: "prior-2",
        content: "Sí, ¿para qué día?",
        createdAt: new Date("2026-10-15T19:58:00.000Z"),
      },
      {
        relatedInboundMessageId: "prior-1",
        content: "¿Qué día quieres?",
        createdAt: new Date("2026-10-15T19:56:00.000Z"),
      },
    ]);
    mocks.complete.mockResolvedValue({ type: "text", text: "Entendido." });

    await processTelegramInbound(inbound.id);

    expect(mocks.complete.mock.calls[0]?.[0].conversationHistory).toEqual([
      { role: "user", content: "Añade montar en bici" },
      { role: "assistant", content: "¿Qué día quieres?" },
      { role: "user", content: "¿Y mañana?" },
      { role: "assistant", content: "Sí, ¿para qué día?" },
    ]);
  });

  it("no reejecuta una herramienta para un mensaje que ya fue procesado", async () => {
    mocks.prisma.inboundMessage.findUnique.mockResolvedValue({ ...inbound, status: "PROCESSED" });
    mocks.prisma.outboundMessage.findFirst.mockResolvedValue({ ...outbound, status: "SENT" });
    mocks.prisma.outboundMessage.findUnique.mockResolvedValue({ ...outbound, status: "SENT" });

    await processTelegramInbound(inbound.id);

    expect(mocks.tx.task.create).not.toHaveBeenCalled();
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("conserva como pendiente y agenda reintento si Ollama falla", async () => {
    mocks.prisma.externalAccount.findUnique.mockResolvedValue({ userId: "user-1" });
    mocks.prisma.inboundMessage.findUnique.mockResolvedValue({
      ...inbound,
      content: "Registra una llamada a Pedro como tarea",
    });
    mocks.complete.mockRejectedValue(new Error("local Ollama is unavailable"));

    await expect(processTelegramInbound(inbound.id)).rejects.toThrow("local Ollama is unavailable");

    expect(mocks.prisma.inboundMessage.update).toHaveBeenCalledWith({
      where: { id: inbound.id },
      data: expect.objectContaining({
        status: "RETRYING",
        retryCount: { increment: 1 },
        lastError: "Telegram message processing failed",
      }),
    });
    expect(mocks.tx.task.create).not.toHaveBeenCalled();
    expect(mocks.tx.outboundMessage.create).not.toHaveBeenCalled();
  });

  it("deduplica por la clave única del mensaje entrante", async () => {
    const duplicate = new Prisma.PrismaClientKnownRequestError("duplicate", {
      code: "P2002",
      clientVersion: "test",
    });
    mocks.prisma.externalAccount.findUnique.mockResolvedValue({ userId: "user-1" });
    mocks.prisma.inboundMessage.create.mockRejectedValue(duplicate);
    mocks.prisma.inboundMessage.findFirst.mockResolvedValue({ ...inbound, status: "PROCESSED" });

    await ingestTelegramUpdate({
      update_id: 10,
      message: {
        message_id: 7,
        text: "Añade llamar a Pedro",
        from: { id: 456 },
        chat: { id: 123, type: "private" },
      },
    });

    expect(mocks.prisma.inboundMessage.findFirst).toHaveBeenCalledWith({
      where: { provider: "telegram", externalMessageId: "123:7" },
    });
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("vincula una cuenta de Telegram con un código de un solo uso y responde por outbox", async () => {
    const rawCode = "0123456789abcdef";
    const codeDigest = createHash("sha256").update(rawCode).digest("hex");
    const unlinkedInbound = {
      ...inbound,
      userId: null,
      content: `/start ${codeDigest}`,
      rawPayload: { message: { from: { username: "orion_user" } } },
    };
    mocks.prisma.externalAccount.findUnique.mockResolvedValue(null);
    mocks.prisma.inboundMessage.create.mockResolvedValue(unlinkedInbound);
    mocks.prisma.inboundMessage.findUnique.mockResolvedValue(unlinkedInbound);
    mocks.tx.inboundMessage.findUnique.mockResolvedValue({ ...unlinkedInbound, status: "PROCESSING" });
    mocks.redis.eval.mockResolvedValue("user-2");
    mocks.tx.outboundMessage.create.mockResolvedValue({
      ...outbound,
      userId: "user-2",
      content: "Cuenta vinculada. Ya puedes escribirme para gestionar tus tareas.",
    });

    await ingestTelegramUpdate({
      update_id: 11,
      message: {
        message_id: 8,
        text: "/start 0123456789abcdef",
        from: { id: 456, username: "orion_user" },
        chat: { id: 123, type: "private" },
      },
    });
    await processTelegramInbound(inbound.id);

    expect(mocks.redis.eval).toHaveBeenCalledWith(
      expect.stringContaining('redis.call("GET", KEYS[1])'),
      2,
      `orion:telegram:link:${codeDigest}`,
      `momentum:telegram:link:${codeDigest}`,
      codeDigest,
      "orion:telegram:link:active:",
      "momentum:telegram:link:active:",
    );
    expect(mocks.prisma.externalAccount.create).toHaveBeenCalledWith({
      data: {
        userId: "user-2",
        provider: "telegram",
        providerUserId: "456",
        metadata: { username: "orion_user" },
      },
    });
    const storedInbound = mocks.prisma.inboundMessage.create.mock.calls[0]?.[0]?.data;
    expect(storedInbound?.content).toBe(`/start ${codeDigest}`);
    expect(JSON.stringify(storedInbound?.rawPayload)).not.toContain(rawCode);
    expect(mocks.tx.outboundMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: "user-2",
        content: "Cuenta vinculada. Ya puedes escribirme para gestionar tus tareas.",
      }),
    });
  });

  it("rechaza un código caducado o ya consumido sin crear una vinculación", async () => {
    const expiredInbound = {
      ...inbound,
      userId: null,
      content: `/start ${"a".repeat(64)}`,
    };
    mocks.prisma.externalAccount.findUnique.mockResolvedValue(null);
    mocks.prisma.inboundMessage.findUnique.mockResolvedValue(expiredInbound);
    mocks.redis.eval.mockResolvedValue(null);

    await processTelegramInbound(expiredInbound.id);

    expect(mocks.redis.eval).toHaveBeenCalledWith(
      expect.stringContaining('redis.call("DEL", KEYS[1], KEYS[2])'),
      2,
      `orion:telegram:link:${"a".repeat(64)}`,
      `momentum:telegram:link:${"a".repeat(64)}`,
      "a".repeat(64),
      "orion:telegram:link:active:",
      "momentum:telegram:link:active:",
    );
    expect(mocks.prisma.externalAccount.create).not.toHaveBeenCalled();
    expect(mocks.tx.outboundMessage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          content: "El código de vinculación no es válido o ha caducado.",
        }),
      }),
    );
  });

  it("does not reassign a Telegram identity already linked to a different ORION user", async () => {
    const code = "b".repeat(64);
    const alreadyLinked = {
      ...inbound,
      userId: null,
      content: `/start ${code}`,
    };
    const conflict = new Prisma.PrismaClientKnownRequestError("duplicate Telegram identity", {
      code: "P2002",
      clientVersion: "test",
    });
    mocks.prisma.externalAccount.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ userId: "different-user" });
    mocks.prisma.inboundMessage.findUnique.mockResolvedValue(alreadyLinked);
    mocks.redis.eval.mockResolvedValue("user-2");
    mocks.prisma.externalAccount.create.mockRejectedValue(conflict);

    await processTelegramInbound(alreadyLinked.id);

    expect(mocks.prisma.externalAccount.create).toHaveBeenCalledWith({
      data: { userId: "user-2", provider: "telegram", providerUserId: "456" },
    });
    expect(mocks.tx.outboundMessage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: null,
          content: "Esta cuenta de Telegram ya está vinculada a otro usuario.",
        }),
      }),
    );
  });

  it("recupera mensajes y entregas outbox pendientes al iniciar el worker", async () => {
    mocks.prisma.inboundMessage.findMany.mockResolvedValue([{ id: "inbound-retry", retryCount: 4 }]);
    mocks.prisma.outboundMessage.findMany.mockResolvedValue([
      { relatedInboundMessageId: "inbound-sent-pending", retryCount: 2 },
    ]);
    mocks.prisma.inboundMessage.findUnique.mockResolvedValue({
      id: "inbound-sent-pending",
      status: "PROCESSED",
    });

    await recoverTelegramQueue();

    expect(mocks.enqueue).toHaveBeenNthCalledWith(1, "inbound-retry", 4);
    expect(mocks.enqueue).toHaveBeenNthCalledWith(2, "inbound-sent-pending", 2, "delivery");
  });
});
