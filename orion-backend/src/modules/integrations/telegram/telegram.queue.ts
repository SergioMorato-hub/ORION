import { Queue } from "bullmq";
import type { InboundMessageJob } from "./telegram.types.js";
import { redisConnection } from "@/shared/database/redis.js";

const QUEUE_NAME = "telegram-inbound";
let inboundQueue: Queue<InboundMessageJob> | undefined;

function getInboundQueue() {
  inboundQueue ??= new Queue<InboundMessageJob>(QUEUE_NAME, {
    connection: redisConnection.duplicate(),
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: "exponential", delay: 2_000 },
      removeOnComplete: 1_000,
      removeOnFail: false,
    },
  });
  return inboundQueue;
}

export async function enqueueTelegramInbound(
  inboundId: string,
  retryCount: number,
  phase: "process" | "delivery" = "process",
) {
  const generation =
    phase === "delivery" ? `${retryCount}-${Date.now()}` : String(retryCount);
  await getInboundQueue().add(
    "process",
    { inboundId },
    { jobId: `telegram-${inboundId}-${phase}-${generation}` },
  );
}

export async function closeTelegramQueue() {
  if (!inboundQueue) return;
  await inboundQueue.close();
  inboundQueue = undefined;
}

export { QUEUE_NAME as TELEGRAM_QUEUE_NAME };
