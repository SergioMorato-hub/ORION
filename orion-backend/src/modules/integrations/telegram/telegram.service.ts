import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { Prisma } from "@prisma/client";
import { env } from "@/config/env.js";
import { prisma } from "@/shared/database/prisma.js";
import { redisConnection } from "@/shared/database/redis.js";
import { eventBus } from "@/shared/events/event-bus.js";
import { logger } from "@/shared/logging/logger.js";
import {
  continueAssistantTurn,
  executeAndVerifyAssistantIntent,
  interpretAssistantMessage,
  type AssistantDomainEvent,
} from "@/modules/assistant/assistant.service.js";
import type { AssistantIntent } from "@/modules/assistant/intent-parser.js";
import { buildAssistantContext } from "@/modules/assistant/assistant-context.js";
import {
  loadPendingAssistantOperation,
  persistPendingAssistantOperation,
} from "@/modules/assistant/pending-operation.js";
import { enqueueTelegramInbound } from "./telegram.queue.js";
import type { TelegramUpdate } from "./telegram.schemas.js";

const LINK_CODE_PREFIX = "orion:telegram:link:";
const ACTIVE_CODE_PREFIX = "orion:telegram:link:active:";
const LEGACY_LINK_CODE_PREFIX = "momentum:telegram:link:";
const LEGACY_ACTIVE_CODE_PREFIX = "momentum:telegram:link:active:";

const consumeLinkCodeScript = `
local userId = redis.call("GET", KEYS[1])
if not userId then userId = redis.call("GET", KEYS[2]) end
if not userId then return false end
redis.call("DEL", KEYS[1], KEYS[2])
local activeKey = ARGV[2] .. userId
local legacyActiveKey = ARGV[3] .. userId
if redis.call("GET", activeKey) == ARGV[1] then redis.call("DEL", activeKey) end
if redis.call("GET", legacyActiveKey) == ARGV[1] then redis.call("DEL", legacyActiveKey) end
return userId
`;

function isUniqueConstraintError(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function rawPayloadAsJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function isLinkCommand(text: string) {
  return /^\/start(?:@\w+)?(?:\s|$)/i.test(text.trim());
}

function linkCodeFromMessage(text: string) {
  return text.trim().match(/^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{16,})$/i)?.[1];
}

function extractTelegramUser(payload: Prisma.JsonValue | undefined): { username?: string } | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !("message" in payload)) return null;
  const message = payload.message;
  if (!message || typeof message !== "object" || Array.isArray(message) || !("from" in message)) return null;
  const from = message.from;
  if (!from || typeof from !== "object" || Array.isArray(from) || !("username" in from)) return null;
  return typeof from.username === "string" ? { username: from.username } : null;
}

async function findTelegramAccount(telegramUserId: string) {
  return prisma.externalAccount.findUnique({
    where: {
      provider_providerUserId: { provider: "telegram", providerUserId: telegramUserId },
    },
  });
}

export async function ingestTelegramUpdate(
  update: TelegramUpdate,
  allowedUserIds: readonly string[] = env.TELEGRAM_ALLOWED_USER_IDS,
) {
  const message = update.message;
  if (!message?.text || message.chat.type !== "private") return;

  const telegramUserId = String(message.from.id);
  const linkedAccount = await findTelegramAccount(telegramUserId);
  const isStartCommand = isLinkCommand(message.text);
  const authorized = allowedUserIds.includes(telegramUserId) || Boolean(linkedAccount) || isStartCommand;
  const externalMessageId = `${message.chat.id}:${message.message_id}`;
  const code = linkCodeFromMessage(message.text);
  const safeText = code
    ? message.text.replace(code, createHash("sha256").update(code).digest("hex"))
    : message.text;
  const safeUpdate = code
    ? { ...update, message: { ...message, text: safeText } }
    : update;

  let inbound;
  try {
    inbound = await prisma.inboundMessage.create({
      data: {
        provider: "telegram",
        externalMessageId,
        externalConversationId: String(message.chat.id),
        externalUserId: telegramUserId,
        userId: linkedAccount?.userId ?? null,
        content: authorized ? safeText : null,
        rawPayload: authorized
          ? rawPayloadAsJson(safeUpdate)
          : {
              update_id: update.update_id,
              message: {
                message_id: message.message_id,
                from: { id: message.from.id },
                chat: { id: message.chat.id, type: message.chat.type },
              },
            },
        providerTimestamp: message.date ? new Date(message.date * 1_000) : undefined,
        status: authorized ? "PENDING" : "IGNORED",
        processedAt: authorized ? undefined : new Date(),
      },
    });
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    inbound = await prisma.inboundMessage.findFirst({
      where: { provider: "telegram", externalMessageId },
    });
    if (!inbound) throw error;
  }

  if (inbound.status === "PROCESSED" || inbound.status === "IGNORED") return;
  await enqueueTelegramInbound(inbound.id, inbound.retryCount);
}

export async function recoverTelegramQueue() {
  const staleProcessingBefore = new Date(Date.now() - 5 * 60_000);
  await prisma.inboundMessage.updateMany({
    where: {
      provider: "telegram",
      status: "PROCESSING",
      updatedAt: { lt: staleProcessingBefore },
    },
    data: { status: "RETRYING" },
  });
  await prisma.outboundMessage.updateMany({
    where: {
      channel: "telegram",
      status: "SENDING",
      updatedAt: { lt: staleProcessingBefore },
    },
    data: { status: "RETRYING" },
  });

  const pendingInbound = await prisma.inboundMessage.findMany({
    where: { provider: "telegram", status: { in: ["PENDING", "RETRYING", "FAILED"] } },
    orderBy: [{ providerTimestamp: "asc" }, { receivedAt: "asc" }],
    select: { id: true, retryCount: true },
  });
  for (const inbound of pendingInbound) {
    await enqueueTelegramInbound(inbound.id, inbound.retryCount);
  }

  const pendingOutbound = await prisma.outboundMessage.findMany({
    where: { channel: "telegram", status: { in: ["PENDING", "SENDING", "RETRYING"] } },
    select: { relatedInboundMessageId: true, retryCount: true },
  });
  for (const outbound of pendingOutbound) {
    if (!outbound.relatedInboundMessageId) continue;
    const inbound = await prisma.inboundMessage.findUnique({
      where: { id: outbound.relatedInboundMessageId },
      select: { id: true, status: true },
    });
    if (!inbound) {
      throw new Error(`Outbox message references missing Telegram inbound "${outbound.relatedInboundMessageId}"`);
    }
    if (inbound.status === "PROCESSED") {
      await enqueueTelegramInbound(inbound.id, outbound.retryCount, "delivery");
    }
  }
}

async function resolveTelegramLink(inbound: {
  externalUserId: string | null;
  content: string | null;
  rawPayload?: Prisma.JsonValue;
}) {
  if (!inbound.externalUserId || !inbound.content) {
    return { userId: null, response: "No he podido identificar tu cuenta de Telegram." };
  }

  const existing = await findTelegramAccount(inbound.externalUserId);
  if (existing) {
    if (isLinkCommand(inbound.content)) {
      return { userId: existing.userId, response: "Tu cuenta de Telegram ya está vinculada." };
    }
    return { userId: existing.userId };
  }

  const code = linkCodeFromMessage(inbound.content);
  if (!code) {
    return {
      userId: null,
      response: "Abre Ajustes → Telegram en ORION, genera un código y envíamelo aquí como /start <código>.",
    };
  }

  const userId = await redisConnection.eval(
    consumeLinkCodeScript,
    2,
    `${LINK_CODE_PREFIX}${code}`,
    `${LEGACY_LINK_CODE_PREFIX}${code}`,
    code,
    ACTIVE_CODE_PREFIX,
    LEGACY_ACTIVE_CODE_PREFIX,
  );
  if (!userId) {
    return { userId: null, response: "El código de vinculación no es válido o ha caducado." };
  }

  const telegramUser = extractTelegramUser(inbound.rawPayload);
  try {
    await prisma.externalAccount.create({
      data: {
        userId: String(userId),
        provider: "telegram",
        providerUserId: inbound.externalUserId,
        metadata: telegramUser?.username ? { username: telegramUser.username } : undefined,
      },
    });
  } catch (error) {
    if (!isUniqueConstraintError(error)) {
      throw error;
    }
    const account = await findTelegramAccount(inbound.externalUserId);
    if (!account || account.userId !== String(userId)) {
      return { userId: null, response: "Esta cuenta de Telegram ya está vinculada a otro usuario." };
    }
  }

  return { userId: String(userId), response: "Cuenta vinculada. Ya puedes escribirme para gestionar tus tareas." };
}

async function deliverTelegramOutbound(outboundId: string, chatId: string) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is not configured");

  let outbound = await prisma.outboundMessage.findUnique({ where: { id: outboundId } });
  if (!outbound) throw new Error(`Telegram outbox message "${outboundId}" was not found`);
  if (outbound.status === "SENT") return;

  const claimed = await prisma.outboundMessage.updateMany({
    where: { id: outboundId, status: { in: ["PENDING", "RETRYING", "FAILED"] } },
    data: { status: "SENDING", lastError: null },
  });
  if (claimed.count !== 1) {
    outbound = await prisma.outboundMessage.findUnique({ where: { id: outboundId } });
    if (!outbound || outbound.status !== "SENDING") return;
    return;
  }
  outbound = await prisma.outboundMessage.findUnique({ where: { id: outboundId } });
  if (!outbound) throw new Error(`Telegram outbox message "${outboundId}" was not found`);

  try {
    const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: outbound.content }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Telegram returned HTTP ${response.status}`);

    const result: unknown = await response.json();
    if (
      typeof result !== "object" ||
      result === null ||
      !("ok" in result) ||
      result.ok !== true
    ) {
      throw new Error("Telegram rejected the sendMessage request");
    }
    await prisma.outboundMessage.update({
      where: { id: outbound.id },
      data: { status: "SENT", lastError: null },
    });
  } catch (error) {
    await prisma.outboundMessage.update({
      where: { id: outbound.id },
      data: {
        status: "RETRYING",
        retryCount: { increment: 1 },
        lastError: "Telegram message delivery failed",
      },
    });
    throw error;
  }
}

async function claimTelegramInbound(inboundId: string) {
  const result = await prisma.inboundMessage.updateMany({
    where: {
      id: inboundId,
      status: { in: ["RECEIVED", "PENDING", "RETRYING", "FAILED"] },
    },
    data: { status: "PROCESSING" },
  });
  return result.count === 1;
}

async function deliverProcessedInbound(inboundId: string, chatId: string) {
  const outbound = await prisma.outboundMessage.findFirst({
    where: { relatedInboundMessageId: inboundId },
  });
  if (!outbound) throw new Error(`Processed Telegram inbound "${inboundId}" has no outbox response`);
  await deliverTelegramOutbound(outbound.id, chatId);
}

export async function processTelegramInbound(inboundId: string) {
  const inbound = await prisma.inboundMessage.findUnique({ where: { id: inboundId } });
  if (!inbound || inbound.provider !== "telegram") {
    throw new Error(`Telegram inbound message "${inboundId}" was not found`);
  }
  if (inbound.status === "IGNORED") return;

  if (inbound.status === "PROCESSED") {
    if (!inbound.externalConversationId) throw new Error(`Telegram inbound "${inbound.id}" has no chat ID`);
    await deliverProcessedInbound(inbound.id, inbound.externalConversationId);
    return;
  }
  if (inbound.status === "PROCESSING") return;
  if (!(await claimTelegramInbound(inbound.id))) {
    const current = await prisma.inboundMessage.findUnique({ where: { id: inbound.id } });
    if (current?.status === "PROCESSED" && current.externalConversationId) {
      await deliverProcessedInbound(current.id, current.externalConversationId);
    }
    return;
  }

  if (!inbound.externalConversationId) {
    await prisma.inboundMessage.update({
      where: { id: inbound.id },
      data: { status: "IGNORED", processedAt: new Date() },
    });
    return;
  }
  const chatId = inbound.externalConversationId;

  const requestStartedAt = performance.now();
  let contextLoadMs = 0;
  let interpretationMs = 0;
  let executionAndPersistenceMs = 0;
  let toolExecutionMs = 0;
  let messagePersistenceMs = 0;
  let deliveryMs = 0;
  let stage = "preparation";
  let stageStartedAt = requestStartedAt;
  let intentType: AssistantIntent["type"] | undefined;
  let pendingOperation: Awaited<ReturnType<typeof loadPendingAssistantOperation>> | undefined;
  let assistantContext: Awaited<ReturnType<typeof buildAssistantContext>> | undefined;
  let adaptiveExecution: { response: string; events: AssistantDomainEvent[] } | undefined;
  let assistantTurnStartedAt = Date.now();
  try {
    let userId = inbound.userId;
    let responseText: string | undefined;
    let intent: AssistantIntent | undefined;
    if (!userId) {
      const result = await resolveTelegramLink(inbound);
      userId = result.userId;
      responseText = result.response;
    } else if (inbound.content && isLinkCommand(inbound.content)) {
      responseText = "Tu cuenta de Telegram ya está vinculada.";
    } else if (inbound.content) {
      stage = "context_retrieval";
      stageStartedAt = performance.now();
      const contextStartedAt = performance.now();
      const providerTimestamp = inbound.providerTimestamp ?? inbound.receivedAt;
      assistantContext = await buildAssistantContext(
        prisma,
        userId,
        providerTimestamp,
      );

      const recentInbound = await prisma.inboundMessage.findMany({
        where: {
          provider: "telegram",
          userId,
          externalConversationId: inbound.externalConversationId,
          status: "PROCESSED",
          id: { not: inbound.id },
        },
        orderBy: { receivedAt: "desc" },
        take: 4,
        select: { id: true, content: true, receivedAt: true },
      });
      const recentOutbound = recentInbound.length
        ? await prisma.outboundMessage.findMany({
            where: {
              channel: "telegram",
              userId,
              relatedInboundMessageId: { in: recentInbound.map((message) => message.id) },
            },
            select: { relatedInboundMessageId: true, content: true, createdAt: true },
          })
        : [];
      pendingOperation = await loadPendingAssistantOperation(
        prisma,
        userId,
        `telegram:${inbound.externalConversationId}`,
        new Date(),
      );
      const outboundByInbound = new Map(
        recentOutbound.map((message) => [
          message.relatedInboundMessageId,
          { content: message.content, createdAt: message.createdAt },
        ]),
      );
      const conversationHistory = [...recentInbound].reverse()
        .flatMap((message) => [
          ...(message.content ? [{
            role: "user" as const,
            content: message.content,
            createdAt: message.receivedAt,
          }] : []),
          ...(outboundByInbound.has(message.id)
            ? [{
                role: "assistant" as const,
                content: outboundByInbound.get(message.id)!.content,
                createdAt: outboundByInbound.get(message.id)!.createdAt,
              }]
            : []),
        ]);
      const taskCandidates = await prisma.task.findMany({
        where: { userId, status: { in: ["TODO", "IN_PROGRESS"] } },
        orderBy: { updatedAt: "desc" },
        take: 10,
        select: { title: true, dueAt: true, endAt: true, priority: true },
      });
      contextLoadMs = Math.round(performance.now() - contextStartedAt);
      stage = "interpretation";
      stageStartedAt = performance.now();
      const interpretationStartedAt = performance.now();
      try {
        assistantTurnStartedAt = Date.now();
        intent = await interpretAssistantMessage(inbound.content, undefined, {
          providerTimestamp,
          timezone: assistantContext.user.timezone,
          conversationHistory,
          taskCandidates,
          pendingOperation,
          personalContext: assistantContext,
          signal: AbortSignal.timeout(env.ASSISTANT_MAX_TURN_MS),
        });
      } finally {
        interpretationMs = Math.round(performance.now() - interpretationStartedAt);
      }
      intentType = intent.type;
      stage = "adaptive_execution";
      stageStartedAt = performance.now();
      const cycle = await continueAssistantTurn(
        inbound.content,
        intent,
        {
          providerTimestamp,
          timezone: assistantContext.user.timezone,
          conversationHistory,
          taskCandidates,
          pendingOperation,
          personalContext: assistantContext,
          signal: AbortSignal.timeout(env.ASSISTANT_MAX_TURN_MS),
        },
        (step) => prisma.$transaction((tx) =>
          executeAndVerifyAssistantIntent(
            tx,
            userId!,
            step,
            providerTimestamp,
            inbound.content ?? "",
          ),
        ),
        undefined,
        (error, errorStage) => logger.error({
          inboundMessageId: inbound.id,
          stage: errorStage,
          errorCode: error instanceof Error ? error.name : "unknown",
        }, "Telegram assistant adaptive step failed"),
        assistantTurnStartedAt,
      );
      adaptiveExecution = { response: cycle.response, events: cycle.events as AssistantDomainEvent[] };
      intent = cycle.finalIntent;
      intentType = cycle.finalIntent.type;
      toolExecutionMs = Math.round(performance.now() - stageStartedAt);
    }

    stage = "execution_and_persistence";
    stageStartedAt = performance.now();
    const executionStartedAt = performance.now();
    const committed = await prisma.$transaction(async (tx) => {
      const current = await tx.inboundMessage.findUnique({ where: { id: inbound.id } });
      if (!current) throw new Error(`Telegram inbound message "${inbound.id}" disappeared`);
      if (current.status === "PROCESSED") {
        const existing = await tx.outboundMessage.findFirst({
          where: { relatedInboundMessageId: current.id },
        });
        if (!existing) throw new Error(`Processed Telegram inbound "${current.id}" has no outbox response`);
        return { outbound: existing, events: [] as AssistantDomainEvent[] };
      }
      if (current.status === "IGNORED") return { outbound: null, events: [] as AssistantDomainEvent[] };
      if (current.status !== "PROCESSING") {
        throw new Error(`Telegram inbound "${current.id}" is not claimed for processing`);
      }

      const events: AssistantDomainEvent[] = adaptiveExecution?.events ?? [];
      const content = adaptiveExecution?.response ?? responseText ?? "No he podido procesar ese mensaje.";
      if (intent) {
        if (!userId) throw new Error("Assistant intent has no linked user");
        await persistPendingAssistantOperation(
          tx,
          userId,
          `telegram:${inbound.externalConversationId}`,
          pendingOperation?.version,
          intent,
          new Date(),
        );
      }

      const persistenceStartedAt = performance.now();
      await tx.inboundMessage.update({
        where: { id: current.id },
        data: {
          userId,
          status: "PROCESSED",
          processedAt: new Date(),
          failedAt: null,
          lastError: null,
        },
      });

      const outbound = await tx.outboundMessage.create({
        data: {
          userId,
          channel: "telegram",
          content,
          relatedInboundMessageId: current.id,
          status: "PENDING",
        },
      });
      messagePersistenceMs = Math.round(performance.now() - persistenceStartedAt);
      return { outbound, events };
    });
    executionAndPersistenceMs = Math.round(performance.now() - executionStartedAt);

    if (userId) {
      for (const event of committed.events) {
        switch (event.name) {
          case "task.created":
            eventBus.emit("task.created", userId, event.data);
            break;
          case "task.updated":
            eventBus.emit("task.updated", userId, event.data);
            break;
          case "task.completed":
            eventBus.emit("task.completed", userId, event.data);
            break;
          case "task.deleted":
            eventBus.emit("task.deleted", userId, event.data);
            break;
          case "habit.completed":
            eventBus.emit("habit.completed", userId, event.data);
            break;
        }
      }
    }
    stage = "delivery";
    stageStartedAt = performance.now();
    const deliveryStartedAt = performance.now();
    if (committed.outbound) {
      await deliverTelegramOutbound(committed.outbound.id, chatId);
    }
    deliveryMs = Math.round(performance.now() - deliveryStartedAt);
    logger.info({
      channel: "telegram",
      intent: intentType,
      result: "success",
      contextLoadMs,
      interpretationMs,
      toolExecutionMs,
      messagePersistenceMs,
      executionAndPersistenceMs,
      deliveryMs,
      totalMs: Math.round(performance.now() - requestStartedAt),
    }, "Telegram assistant request completed");
  } catch (error) {
    const failedStageMs = Math.round(performance.now() - stageStartedAt);
    if (stage === "context_retrieval") contextLoadMs = failedStageMs;
    if (stage === "interpretation") interpretationMs = failedStageMs;
    if (stage === "execution_and_persistence") executionAndPersistenceMs = failedStageMs;
    if (stage === "delivery") deliveryMs = failedStageMs;
    const current = await prisma.inboundMessage.findUnique({ where: { id: inbound.id } });
    if (current && current.status !== "PROCESSED" && current.status !== "IGNORED") {
      await prisma.inboundMessage.update({
        where: { id: inbound.id },
        data: {
          status: "RETRYING",
          retryCount: { increment: 1 },
          failedAt: new Date(),
          lastError: "Telegram message processing failed",
        },
      });
    }
    logger.error({
      channel: "telegram",
      intent: intentType,
      stage,
      contextLoadMs,
      interpretationMs,
      toolExecutionMs,
      messagePersistenceMs,
      executionAndPersistenceMs,
      failedStageMs,
      deliveryMs,
      totalMs: Math.round(performance.now() - requestStartedAt),
      errorCode: error instanceof Error ? error.name : "unknown",
    }, "Telegram assistant request failed");
    throw error;
  }
}
