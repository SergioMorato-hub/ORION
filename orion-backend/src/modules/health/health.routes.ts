import type { FastifyInstance } from "fastify";
import { prisma } from "@/shared/database/prisma.js";
import { redisConnection } from "@/shared/database/redis.js";
import { ok } from "@/shared/validation/response.js";

/**
 * GET /health → liveness: el proceso está vivo. Siempre 200 si responde.
 * GET /ready  → readiness: DB y Redis están disponibles. Usado por Docker
 *               healthcheck y por MessageRecoveryService (RELIABILITY.md).
 */
export async function healthRoutes(app: FastifyInstance) {
  app.get("/health", { config: { rateLimit: false } }, async () => ok({ status: "alive" }));

  app.get("/ready", { config: { rateLimit: false } }, async (_request, reply) => {
    const checks: Record<string, boolean> = { database: false, redis: false };

    try {
      await prisma.$queryRaw`SELECT 1`;
      checks.database = true;
    } catch {
      checks.database = false;
    }

    try {
      const pong = await redisConnection.ping();
      checks.redis = pong === "PONG";
    } catch {
      checks.redis = false;
    }

    const ready = Object.values(checks).every(Boolean);
    return reply.status(ready ? 200 : 503).send(ok({ status: ready ? "ready" : "not_ready", checks }));
  });
}
