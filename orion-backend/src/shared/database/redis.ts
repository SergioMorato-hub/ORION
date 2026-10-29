import { Redis } from "ioredis";
import { env } from "@/config/env.js";

/**
 * Conexión Redis compartida. BullMQ requiere maxRetriesPerRequest: null
 * en conexiones usadas por Queues/Workers.
 */
export const redisConnection = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
});

export async function disconnectRedis() {
  await redisConnection.quit();
}
