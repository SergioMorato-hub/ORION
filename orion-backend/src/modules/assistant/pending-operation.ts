import type { Prisma } from "@prisma/client";
import { pendingAssistantOperationSchema, type AssistantIntent } from "./intent-parser.js";

const PENDING_OPERATION_TTL_MS = 24 * 60 * 60 * 1_000;

type PendingOperationDelegate = Pick<Prisma.TransactionClient, "assistantPendingOperation">;

export async function loadPendingAssistantOperation(
  database: PendingOperationDelegate,
  userId: string,
  conversationKey: string,
  now = new Date(),
) {
  const row = await database.assistantPendingOperation.findUnique({
    where: { userId_conversationKey: { userId, conversationKey } },
    select: { id: true, operation: true, version: true, expiresAt: true },
  });
  if (!row) return undefined;
  if (row.expiresAt <= now) {
    await database.assistantPendingOperation.deleteMany({
      where: { id: row.id, version: row.version },
    });
    return undefined;
  }
  return {
    operation: pendingAssistantOperationSchema.parse(row.operation),
    version: row.version,
  };
}

export async function persistPendingAssistantOperation(
  tx: PendingOperationDelegate,
  userId: string,
  conversationKey: string,
  expectedVersion: number | undefined,
  intent: AssistantIntent,
  now = new Date(),
) {
  const draft = intent.type === "ask_clarification" ? intent.input.draft : undefined;
  if (draft) {
    const operation = pendingAssistantOperationSchema.parse(draft);
    const expiresAt = new Date(now.getTime() + PENDING_OPERATION_TTL_MS);
    if (expectedVersion === undefined) {
      await tx.assistantPendingOperation.create({
        data: { userId, conversationKey, operation, expiresAt },
      });
      return;
    }
    const updated = await tx.assistantPendingOperation.updateMany({
      where: { userId, conversationKey, version: expectedVersion },
      data: { operation, expiresAt, version: { increment: 1 } },
    });
    if (updated.count !== 1) throw new Error("Pending assistant operation changed concurrently; retry the message");
    return;
  }

  if (expectedVersion !== undefined) {
    const deleted = await tx.assistantPendingOperation.deleteMany({
      where: { userId, conversationKey, version: expectedVersion },
    });
    if (deleted.count !== 1) throw new Error("Pending assistant operation changed concurrently; retry the message");
  }
}
