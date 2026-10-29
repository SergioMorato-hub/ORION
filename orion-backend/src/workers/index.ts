import { Worker } from "bullmq";
import { logger } from "@/shared/logging/logger.js";
import { redisConnection, disconnectRedis } from "@/shared/database/redis.js";
import { disconnectPrisma } from "@/shared/database/prisma.js";
import { processTelegramInbound, recoverTelegramQueue } from "@/modules/integrations/telegram/telegram.service.js";
import { closeTelegramQueue, TELEGRAM_QUEUE_NAME } from "@/modules/integrations/telegram/telegram.queue.js";
import type { InboundMessageJob } from "@/modules/integrations/telegram/telegram.types.js";
import { env } from "@/config/env.js";
import { runTelegramLongPolling } from "@/modules/integrations/telegram/telegram.poller.js";

const worker = new Worker<InboundMessageJob>(
  TELEGRAM_QUEUE_NAME,
  async (job) => processTelegramInbound(job.data.inboundId),
  { connection: redisConnection.duplicate(), concurrency: 1 },
);

worker.on("failed", (job, error) => {
  logger.error({ jobId: job?.id, err: error }, "Telegram inbound job failed");
});
worker.on("error", (error) => {
  logger.error({ err: error }, "Telegram worker error");
});

let shuttingDown = false;
const pollingController = new AbortController();
let pollingTask: Promise<void> | undefined;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Stopping Telegram worker");
  try {
    pollingController.abort();
    await pollingTask;
    await worker.close();
    await closeTelegramQueue();
    await disconnectPrisma();
    await disconnectRedis();
  } catch (error) {
    logger.error({ err: error }, "Telegram worker shutdown failed");
    process.exitCode = 1;
  }
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

async function start() {
  await worker.waitUntilReady();
  await recoverTelegramQueue();
  if (env.TELEGRAM_BOT_TOKEN) {
    pollingTask = runTelegramLongPolling(pollingController.signal);
    void pollingTask.catch((error: unknown) => {
      logger.fatal(
        { errorCode: error instanceof Error ? error.name : "unknown" },
        "Telegram long polling stopped unexpectedly",
      );
      void shutdown("POLLING_FAILURE");
    });
  } else {
    logger.info("Telegram long polling is disabled because TELEGRAM_BOT_TOKEN is not configured");
  }
  logger.info("ORION message worker started");
}

void start().catch((error: unknown) => {
  logger.fatal({ err: error }, "Telegram worker failed to start");
  void shutdown("STARTUP_FAILURE");
  process.exitCode = 1;
});
