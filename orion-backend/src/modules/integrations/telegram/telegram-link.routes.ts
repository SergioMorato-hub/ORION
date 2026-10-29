import { createHash, randomBytes } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { env } from "@/config/env.js";
import { prisma } from "@/shared/database/prisma.js";
import { redisConnection } from "@/shared/database/redis.js";
import { RateLimitedError } from "@/shared/errors/app-error.js";
import { authenticate } from "@/shared/middleware/authenticate.js";
import { ok } from "@/shared/validation/response.js";
import { TELEGRAM_BOT_USERNAME } from "./telegram.constants.js";

const LINK_CODE_TTL_SECONDS = 10 * 60;
const RATE_LIMIT_WINDOW_SECONDS = 15 * 60;
const MAX_LINK_CODES_PER_WINDOW = 5;
const LINK_CODE_PREFIX = "momentum:telegram:link:";
const ACTIVE_CODE_PREFIX = "momentum:telegram:link:active:";
const GENERATION_LIMIT_PREFIX = "momentum:telegram:link:limit:";

const consumeGenerationSlotScript = `
local count = redis.call("INCR", KEYS[1])
if count == 1 then redis.call("EXPIRE", KEYS[1], ARGV[1]) end
return count
`;

const rotateLinkCodeScript = `
local previous = redis.call("GET", KEYS[1])
if previous then redis.call("DEL", ARGV[3] .. previous) end
redis.call("SET", KEYS[2], ARGV[1], "EX", ARGV[2])
redis.call("SET", KEYS[1], ARGV[4], "EX", ARGV[2])
return 1
`;

const revokeLinkCodeScript = `
local active = redis.call("GET", KEYS[1])
if active then redis.call("DEL", ARGV[1] .. active) end
return redis.call("DEL", KEYS[1])
`;

function readUsername(metadata: unknown): string | null {
  if (typeof metadata !== "object" || metadata === null || !("username" in metadata)) return null;
  return typeof metadata.username === "string" && metadata.username.length > 0
    ? metadata.username
    : null;
}

export const telegramLinkRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", authenticate);

  app.get("/status", async (request) => {
    const account = await prisma.externalAccount.findFirst({
      where: { userId: request.userId!, provider: "telegram" },
      select: { metadata: true, createdAt: true },
    });
    const activeKey = `${ACTIVE_CODE_PREFIX}${request.userId}`;
    const activeCode = account ? null : await redisConnection.get(activeKey);
    const ttl = activeCode ? await redisConnection.ttl(activeKey) : -2;

    return ok({
      linked: Boolean(account),
      username: account ? readUsername(account.metadata) : null,
      linkedAt: account?.createdAt ?? null,
      pendingCodeExpiresAt: ttl > 0 ? new Date(Date.now() + ttl * 1_000) : null,
      configured: Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_MODE === "polling"),
      botUsername: TELEGRAM_BOT_USERNAME,
      botUrl: `https://t.me/${TELEGRAM_BOT_USERNAME}`,
    });
  });

  app.post("/connect", async (request, reply) => {
    if (!env.TELEGRAM_BOT_TOKEN || env.TELEGRAM_MODE !== "polling") {
      return reply.status(503).send({
        success: false,
        error: {
          code: "TELEGRAM_NOT_CONFIGURED",
          message: "Telegram no está configurado en este servidor.",
        },
      });
    }

    const userId = request.userId!;
    const attempts = await redisConnection.eval(
      consumeGenerationSlotScript,
      1,
      `${GENERATION_LIMIT_PREFIX}${userId}`,
      RATE_LIMIT_WINDOW_SECONDS,
    );
    if (Number(attempts) > MAX_LINK_CODES_PER_WINDOW) {
      throw new RateLimitedError("Has generado varios códigos. Espera unos minutos antes de intentarlo de nuevo.");
    }

    const code = randomBytes(32).toString("base64url");
    const digest = createHash("sha256").update(code).digest("hex");
    const activeKey = `${ACTIVE_CODE_PREFIX}${userId}`;
    const codeKey = `${LINK_CODE_PREFIX}${digest}`;
    await redisConnection.eval(
      rotateLinkCodeScript,
      2,
      activeKey,
      codeKey,
      userId,
      LINK_CODE_TTL_SECONDS,
      LINK_CODE_PREFIX,
      digest,
    );

    return ok({
      code,
      command: `/start ${code}`,
      expiresAt: new Date(Date.now() + LINK_CODE_TTL_SECONDS * 1_000),
      expiresInSeconds: LINK_CODE_TTL_SECONDS,
    });
  });

  app.delete("/connection", async (request, reply) => {
    const userId = request.userId!;
    await redisConnection.eval(
      revokeLinkCodeScript,
      1,
      `${ACTIVE_CODE_PREFIX}${userId}`,
      LINK_CODE_PREFIX,
    );
    await prisma.externalAccount.deleteMany({
      where: { userId, provider: "telegram" },
    });
    return reply.status(204).send();
  });
};
