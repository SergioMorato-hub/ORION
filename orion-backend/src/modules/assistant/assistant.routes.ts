import { Prisma } from "@prisma/client";
import { performance } from "node:perf_hooks";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod/v4";
import {
  continueAssistantTurn,
  executeAndVerifyAssistantIntent,
  interpretAssistantMessage,
} from "./assistant.service.js";
import type { AssistantDomainEvent } from "./assistant.service.js";
import { buildAssistantContext, recommendAssistantNextAction, selectAssistantContextNeeds } from "./assistant-context.js";
import {
  assistantPreferenceKeySchema,
  assistantPreferenceValueSchema,
  deleteAssistantPreference,
  listAssistantPreferences,
  setAssistantPreference,
} from "./assistant-preferences.service.js";
import type { AssistantIntent } from "./intent-parser.js";
import { env } from "@/config/env.js";
import { ConflictError, ForbiddenError } from "@/shared/errors/app-error.js";
import { prisma } from "@/shared/database/prisma.js";
import { logger } from "@/shared/logging/logger.js";
import { eventBus } from "@/shared/events/event-bus.js";
import { authenticate } from "@/shared/middleware/authenticate.js";
import { ok } from "@/shared/validation/response.js";
import {
  loadPendingAssistantOperation,
  persistPendingAssistantOperation,
} from "./pending-operation.js";

const messageSchema = z.object({
  message: z.string().trim().min(1).max(4_000),
  conversationId: z.string().uuid().optional(),
  requestId: z.string().uuid(),
}).strict();
const conversationParamsSchema = z.object({ id: z.string().uuid() });
const preferenceParamsSchema = z.object({ key: assistantPreferenceKeySchema });
const preferenceInputSchema = z.object({
  key: assistantPreferenceKeySchema,
  value: z.unknown(),
}).strict().superRefine(({ key, value }, context) => {
  const result = assistantPreferenceValueSchema(key).safeParse(value);
  if (!result.success) {
    context.addIssue({
      code: "custom",
      path: ["value"],
      message: `Invalid value for preference "${key}"`,
    });
  }
});

type MessageInput = z.infer<typeof messageSchema>;

export const assistantRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", authenticate);

  app.get("/preferences", async (request) => {
    return ok(await listAssistantPreferences(request.userId!));
  });

  app.put("/preferences", { schema: { body: preferenceInputSchema } }, async (request) => {
    const preference = await setAssistantPreference(
      request.userId!,
      request.body.key,
      request.body.value,
    );
    return ok(preference);
  });

  app.delete(
    "/preferences/:key",
    { schema: { params: preferenceParamsSchema } },
    async (request, reply) => {
      await deleteAssistantPreference(request.userId!, request.params.key);
      return reply.status(204).send();
    },
  );

  app.get("/recommendation", async (request) => {
    const snapshot = await buildAssistantContext(prisma, request.userId!, new Date(), {
      openTasks: true,
      todayTasks: true,
      taskStats: true,
    });
    return ok({
      recommendation: recommendAssistantNextAction(snapshot),
      generatedAt: snapshot.now.iso,
    });
  });

  app.get("/conversation/:id/messages", { schema: { params: conversationParamsSchema } }, async (request) => {
    const conversation = await prisma.conversation.findUnique({ where: { id: request.params.id } });
    if (!conversation || conversation.userId !== request.userId || conversation.channel !== "web") {
      throw new ForbiddenError("No tienes acceso a esta conversación.");
    }
    const messages = await prisma.message.findMany({
      where: { conversationId: conversation.id, userId: request.userId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, role: true, content: true, createdAt: true },
    });
    return ok(messages.reverse());
  });

  app.post("/message", { schema: { body: messageSchema } }, async (request) => {
    const requestStartedAt = performance.now();
    const turnStartedAt = Date.now();
    const turnSignal = AbortSignal.timeout(env.ASSISTANT_MAX_TURN_MS);
    const userId = request.userId!;
    const input: MessageInput = request.body;
    const existingUserMessage = await prisma.message.findFirst({
      where: { userId, externalMessageId: `${input.requestId}:user` },
      select: { conversationId: true },
    });
    if (existingUserMessage) {
      const existingAssistantMessage = await prisma.message.findFirst({
        where: { userId, externalMessageId: `${input.requestId}:assistant` },
        select: { content: true },
      });
      if (existingAssistantMessage) {
        return ok({ conversationId: existingUserMessage.conversationId, response: existingAssistantMessage.content });
      }
      throw new ConflictError("ASSISTANT_REQUEST_IN_PROGRESS", "La solicitud todavía se está procesando.");
    }

    let conversationId = input.conversationId;
    if (conversationId) {
      const conversation = await prisma.conversation.findUnique({ where: { id: conversationId } });
      if (!conversation || conversation.userId !== userId || conversation.channel !== "web") {
        throw new ForbiddenError("No tienes acceso a esta conversación.");
      }
    }

    const providerTimestamp = new Date();
    const contextStartedAt = performance.now();
    const recentMessages = conversationId
      ? await prisma.message.findMany({
          where: { conversationId },
          orderBy: { createdAt: "desc" },
          take: 8,
          select: { role: true, content: true, createdAt: true },
        })
      : [];
    const contextResult = await Promise.all([
      buildAssistantContext(
        prisma,
        userId,
        providerTimestamp,
        selectAssistantContextNeeds(
          input.message,
          recentMessages.filter((message) => message.role === "user").map((message) => message.content),
        ),
      ),
      Promise.resolve(recentMessages),
      prisma.task.findMany({
        where: { userId, status: { in: ["TODO", "IN_PROGRESS"] } },
        orderBy: { updatedAt: "desc" },
        take: 10,
        select: { title: true, dueAt: true, endAt: true, priority: true },
      }),
      conversationId
        ? loadPendingAssistantOperation(prisma, userId, `web:${conversationId}`, providerTimestamp)
        : Promise.resolve(undefined),
    ]).catch((error: unknown) => {
      logger.error({
          requestId: input.requestId,
          channel: "web",
          stage: "context_retrieval",
          contextLoadMs: Math.round(performance.now() - contextStartedAt),
          errorCode: error instanceof Error ? error.name : "unknown",
      }, "Assistant context retrieval failed");
      throw error;
    });
    const [personalContext, priorMessages, taskCandidates, pendingOperation] = contextResult;
    const contextLoadMs = Math.round(performance.now() - contextStartedAt);

    const history = priorMessages.reverse().map((message) => ({
      role: message.role === "assistant" ? "assistant" as const : "user" as const,
      content: message.content,
      createdAt: message.createdAt,
    }));
    const interpretationStartedAt = performance.now();
    let intent: AssistantIntent;
    try {
      intent = await interpretAssistantMessage(input.message, undefined, {
        providerTimestamp,
        timezone: personalContext.user.timezone,
        conversationHistory: history,
        taskCandidates,
        pendingOperation,
        personalContext,
        signal: turnSignal,
      });
    } catch (error) {
      logger.error({
        requestId: input.requestId,
        channel: "web",
        stage: "interpretation",
        contextLoadMs,
        interpretationMs: Math.round(performance.now() - interpretationStartedAt),
        errorCode: error instanceof Error ? error.name : "unknown",
      }, "Assistant interpretation failed");
      throw error;
    }
    const interpretationMs = Math.round(performance.now() - interpretationStartedAt);

    const executionStartedAt = performance.now();
    let events: AssistantDomainEvent[] = [];
    let response: string;
    let toolExecutionMs = 0;
    let messagePersistenceMs = 0;
    let activeConversationId: string;
    try {
      activeConversationId = await prisma.$transaction(async (tx) => {
        const activeId = conversationId ?? (await tx.conversation.create({
          data: { userId, channel: "web", title: input.message.slice(0, 120) },
          select: { id: true },
        })).id;
        await tx.message.create({
          data: {
            userId,
            conversationId: activeId,
            channel: "web",
            externalMessageId: `${input.requestId}:user`,
            role: "user",
            content: input.message,
          },
        });
        return activeId;
      });
      conversationId = activeConversationId;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const previous = await prisma.message.findFirst({
          where: { userId, externalMessageId: `${input.requestId}:assistant` },
          select: { content: true, conversationId: true },
        });
        if (previous) return ok({ conversationId: previous.conversationId, response: previous.content });
        throw new ConflictError("ASSISTANT_REQUEST_IN_PROGRESS", "La solicitud ya está siendo procesada.");
      }
      logger.error({
        requestId: input.requestId,
        channel: "web",
        intent: intent.type,
        contextLoadMs,
        interpretationMs,
        toolExecutionMs,
        messagePersistenceMs,
        executionAndPersistenceMs: Math.round(performance.now() - executionStartedAt),
        errorCode: error instanceof Error ? error.name : "unknown",
      }, "Assistant request failed");
      throw error;
    }

    const toolStartedAt = performance.now();
    const cycle = await continueAssistantTurn(
      input.message,
      intent,
      {
        providerTimestamp,
        timezone: personalContext.user.timezone,
        conversationHistory: history,
        taskCandidates,
        pendingOperation,
        personalContext,
        signal: turnSignal,
      },
      (step) => prisma.$transaction((tx) =>
        executeAndVerifyAssistantIntent(tx, userId, step, providerTimestamp, input.message),
      ),
      undefined,
      (error, stage) => logger.error({
        requestId: input.requestId,
        channel: "web",
        stage,
        errorCode: error instanceof Error ? error.name : "unknown",
      }, "Assistant adaptive step failed"),
      turnStartedAt,
    );
    response = cycle.response;
    events = cycle.events as AssistantDomainEvent[];
    toolExecutionMs = Math.round(performance.now() - toolStartedAt);

    const persistenceStartedAt = performance.now();
    await prisma.$transaction(async (tx) => {
      await persistPendingAssistantOperation(
        tx,
        userId,
        `web:${activeConversationId}`,
        pendingOperation?.version,
        cycle.finalIntent,
        providerTimestamp,
      );
      await tx.message.create({
        data: {
          userId,
          conversationId: activeConversationId,
          channel: "web",
          externalMessageId: `${input.requestId}:assistant`,
          role: "assistant",
          content: response,
        },
      });
    });
    messagePersistenceMs = Math.round(performance.now() - persistenceStartedAt);

    for (const event of events) eventBus.emit(event.name, userId, event.data);
    logger.info(
      {
        channel: "web",
        requestId: input.requestId,
        intent: intent.type,
        result: "success",
        contextLoadMs,
        interpretationMs,
        toolExecutionMs,
        messagePersistenceMs,
        executionAndPersistenceMs: Math.round(performance.now() - executionStartedAt),
        totalMs: Math.round(performance.now() - requestStartedAt),
      },
      "Assistant request completed",
    );
    return ok({ conversationId, response });
  });
};
