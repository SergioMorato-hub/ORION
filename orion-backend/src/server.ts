import { buildApp } from "@/app.js";
import { env } from "@/config/env.js";
import { logger } from "@/shared/logging/logger.js";
import { disconnectPrisma } from "@/shared/database/prisma.js";
import { disconnectRedis } from "@/shared/database/redis.js";
import { closeTelegramQueue } from "@/modules/integrations/telegram/telegram.queue.js";
import { cleanupExpiredIcsImportSnapshots } from "@/modules/calendar/ics-import.application.service.js";

const ICS_SNAPSHOT_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1_000;

async function main() {
  const app = await buildApp();

  try {
    logger.info({
      provider: env.LLM_PROVIDER,
      model: env.OLLAMA_MODEL,
      contextSize: env.LLM_CONTEXT_SIZE,
    }, "Assistant inference provider configured");
    await app.listen({ host: env.HOST, port: env.PORT });
    logger.info({ port: env.PORT }, "ORION API listening");
  } catch (err) {
    logger.fatal({ err }, "Failed to start server");
    process.exit(1);
  }

  const cleanupIcsSnapshots = () => {
    void cleanupExpiredIcsImportSnapshots().then((deleted) => {
      if (deleted > 0) logger.info({ deleted }, "Expired ICS import snapshots cleaned up");
    }).catch((err: unknown) => {
      logger.error({ err }, "Failed to clean up expired ICS import snapshots");
    });
  };
  cleanupIcsSnapshots();
  const icsSnapshotCleanupTimer = setInterval(cleanupIcsSnapshots, ICS_SNAPSHOT_CLEANUP_INTERVAL_MS);
  icsSnapshotCleanupTimer.unref();

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "Shutting down gracefully");
    clearInterval(icsSnapshotCleanupTimer);
    try {
      await app.close();
      await closeTelegramQueue();
      await disconnectPrisma();
      await disconnectRedis();
      logger.info("Shutdown complete");
      process.exit(0);
    } catch (err) {
      logger.error({ err }, "Error during shutdown");
      process.exit(1);
    }
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

void main();
