import { buildApp } from "@/app.js";
import { env } from "@/config/env.js";
import { logger } from "@/shared/logging/logger.js";
import { disconnectPrisma } from "@/shared/database/prisma.js";
import { disconnectRedis } from "@/shared/database/redis.js";
import { closeTelegramQueue } from "@/modules/integrations/telegram/telegram.queue.js";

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

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "Shutting down gracefully");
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
