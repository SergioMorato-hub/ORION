import { createHash, randomUUID } from "node:crypto";
import type { Redis } from "ioredis";
import { logger } from "@/shared/logging/logger.js";
import { redisConnection } from "@/shared/database/redis.js";
import { env } from "@/config/env.js";
import { telegramUpdateSchema, type TelegramUpdate } from "./telegram.schemas.js";
import { ingestTelegramUpdate } from "./telegram.service.js";

const LOCK_TTL_MS = 90_000;
const LOCK_RENEW_INTERVAL_MS = 20_000;
const LONG_POLL_SECONDS = 25;
const REQUEST_TIMEOUT_MS = 40_000;
const MAX_BACKOFF_MS = 60_000;

const acquireLockScript = `
if redis.call("GET", KEYS[1]) or redis.call("GET", KEYS[2]) then return false end
redis.call("SET", KEYS[1], ARGV[1], "PX", ARGV[2])
redis.call("SET", KEYS[2], ARGV[1], "PX", ARGV[2])
return "OK"
`;
const renewLockScript = `
if redis.call("GET", KEYS[1]) == ARGV[1] and redis.call("GET", KEYS[2]) == ARGV[1] then
  redis.call("PEXPIRE", KEYS[1], ARGV[2])
  return redis.call("PEXPIRE", KEYS[2], ARGV[2])
end
return 0
`;
const releaseLockScript = `
local released = 0
if redis.call("GET", KEYS[1]) == ARGV[1] then released = released + redis.call("DEL", KEYS[1]) end
if redis.call("GET", KEYS[2]) == ARGV[1] then released = released + redis.call("DEL", KEYS[2]) end
return released
`;

const telegramApiResponseSchema = telegramUpdateSchema.array();

type TelegramResponse<T> =
  | { ok: true; result: T }
  | {
      ok: false;
      error_code?: number;
      parameters?: { retry_after?: number };
    };

export class TelegramPollingError extends Error {
  constructor(
    readonly code: "network" | "http" | "api" | "invalid_response" | "webhook_configured",
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "TelegramPollingError";
  }
}

type PollerOptions = {
  token?: string;
  allowedUserIds?: readonly string[];
  redis?: Redis;
  request?: typeof fetch;
  ingest?: (update: TelegramUpdate, allowedUserIds: readonly string[]) => Promise<void>;
  retryDelay?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  lockRetryMs?: number;
  pollTimeoutSeconds?: number;
  requestTimeoutMs?: number;
  lockTtlMs?: number;
  lockRenewIntervalMs?: number;
};

function delay(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(finish, milliseconds);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    signal.addEventListener("abort", finish, { once: true });
  });
}

function isAbort(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (error instanceof Error && error.name === "AbortError");
}

function backoffDelay(retry: number) {
  return Math.min(1_000 * 2 ** Math.min(retry, 6), MAX_BACKOFF_MS);
}

async function requestTelegram<T>(
  request: typeof fetch,
  token: string,
  method: "getWebhookInfo" | "getUpdates",
  parameters: Record<string, unknown>,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<TelegramResponse<T>> {
  let response: Response;
  try {
    response = await request(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(parameters),
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    });
  } catch (error) {
    if (isAbort(error, signal)) throw error;
    throw new TelegramPollingError("network", "Telegram long polling request failed");
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new TelegramPollingError("invalid_response", "Telegram returned invalid JSON");
  }

  if (!response.ok) {
    const retryAfter =
      typeof payload === "object" &&
      payload !== null &&
      "parameters" in payload &&
      typeof payload.parameters === "object" &&
      payload.parameters !== null &&
      "retry_after" in payload.parameters &&
      typeof payload.parameters.retry_after === "number"
        ? payload.parameters.retry_after
        : undefined;
    throw new TelegramPollingError(
      "http",
      `Telegram long polling request failed with HTTP ${response.status}`,
      retryAfter,
    );
  }

  if (
    typeof payload !== "object" ||
    payload === null ||
    !("ok" in payload) ||
    typeof payload.ok !== "boolean"
  ) {
    throw new TelegramPollingError("invalid_response", "Telegram returned an invalid API response");
  }

  if (payload.ok) {
    if (!("result" in payload)) {
      throw new TelegramPollingError("invalid_response", "Telegram response is missing its result");
    }
    return payload as TelegramResponse<T>;
  }

  const retryAfter =
    "parameters" in payload &&
    typeof payload.parameters === "object" &&
    payload.parameters !== null &&
    "retry_after" in payload.parameters &&
    typeof payload.parameters.retry_after === "number"
      ? payload.parameters.retry_after
      : undefined;
  const errorCode =
    "error_code" in payload && typeof payload.error_code === "number" ? payload.error_code : "unknown";
  if (errorCode === 409) {
    throw new TelegramPollingError(
      "webhook_configured",
      "Telegram rejected getUpdates because webhook or competing poller configuration is active. Inspect getWebhookInfo and Telegram bot consumers.",
    );
  }
  throw new TelegramPollingError("api", `Telegram rejected the long polling request (${errorCode})`, retryAfter);
}

function identityKeys(token: string) {
  const botIdentity = createHash("sha256").update(token).digest("hex").slice(0, 24);
  return {
    lock: `orion:telegram:poller:${botIdentity}:lock`,
    legacyLock: `momentum:telegram:poller:${botIdentity}:lock`,
    offset: `orion:telegram:poller:${botIdentity}:offset`,
    legacyOffset: `momentum:telegram:poller:${botIdentity}:offset`,
  };
}

async function ensureNoWebhook(
  request: typeof fetch,
  token: string,
  signal: AbortSignal,
  requestTimeoutMs: number,
) {
  const result = await requestTelegram<{ url: string }>(
    request,
    token,
    "getWebhookInfo",
    {},
    signal,
    requestTimeoutMs,
  );
  if (!result.ok) throw new TelegramPollingError("invalid_response", "Telegram webhook status is invalid");

  const webhook = result.result as { url?: unknown };
  if (typeof webhook.url !== "string") {
    throw new TelegramPollingError("invalid_response", "Telegram webhook status is invalid");
  }
  if (webhook.url) {
    throw new TelegramPollingError(
      "webhook_configured",
      "A Telegram webhook is still configured. Remove it manually with deleteWebhook and drop_pending_updates=false before polling.",
    );
  }
}

export async function runTelegramLongPolling(
  signal: AbortSignal,
  options: PollerOptions = {},
): Promise<void> {
  const token = options.token ?? env.TELEGRAM_BOT_TOKEN;
  const allowedUserIds = options.allowedUserIds ?? env.TELEGRAM_ALLOWED_USER_IDS;
  if (!token) return;

  const redis = options.redis ?? redisConnection;
  const request = options.request ?? fetch;
  const ingest = options.ingest ?? ingestTelegramUpdate;
  const retryDelay = options.retryDelay ?? delay;
  const lockRetryMs = options.lockRetryMs ?? 5_000;
  const pollTimeoutSeconds = options.pollTimeoutSeconds ?? LONG_POLL_SECONDS;
  const requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  const lockTtlMs = options.lockTtlMs ?? LOCK_TTL_MS;
  const lockRenewIntervalMs = options.lockRenewIntervalMs ?? LOCK_RENEW_INTERVAL_MS;
  const keys = identityKeys(token);

  while (!signal.aborted) {
    const owner = randomUUID();
    let acquired = false;
    try {
      acquired =
        (await redis.eval(acquireLockScript, 2, keys.lock, keys.legacyLock, owner, lockTtlMs)) === "OK";
    } catch {
      logger.warn("Unable to acquire Telegram polling lock; will retry");
      await retryDelay(lockRetryMs, signal);
      continue;
    }
    if (!acquired) {
      await retryDelay(lockRetryMs, signal);
      continue;
    }

    const controller = new AbortController();
    const pollSignal = AbortSignal.any([signal, controller.signal]);
    let lockLost = false;
    let renewing = false;
    let renewal = Promise.resolve();
    const heartbeat = setInterval(() => {
      if (renewing || pollSignal.aborted) return;
      renewing = true;
      renewal = redis
        .eval(renewLockScript, 2, keys.lock, keys.legacyLock, owner, lockTtlMs)
        .then((result) => {
          if (result !== 1) {
            lockLost = true;
            controller.abort();
          }
        })
        .catch(() => {
          lockLost = true;
          controller.abort();
        })
        .finally(() => {
          renewing = false;
        });
    }, lockRenewIntervalMs);

    try {
      await ensureNoWebhook(request, token, pollSignal, requestTimeoutMs);
      let failures = 0;
      while (!pollSignal.aborted) {
        try {
          let storedOffset = await redis.get(keys.offset);
          if (storedOffset === null) {
            storedOffset = await redis.get(keys.legacyOffset);
            if (storedOffset !== null) {
              await redis.set(keys.offset, storedOffset);
              await redis.del(keys.legacyOffset);
            }
          }
          const offset = storedOffset === null ? undefined : Number(storedOffset);
          if (offset !== undefined && !Number.isSafeInteger(offset)) {
            throw new TelegramPollingError("invalid_response", "Stored Telegram polling offset is invalid");
          }

          const result = await requestTelegram<unknown>(
            request,
            token,
            "getUpdates",
            {
              ...(offset === undefined ? {} : { offset }),
              timeout: pollTimeoutSeconds,
              allowed_updates: ["message"],
            },
            pollSignal,
            requestTimeoutMs,
          );
          if (!result.ok) {
            throw new TelegramPollingError("invalid_response", "Telegram updates response is invalid");
          }
          const updates = telegramApiResponseSchema.safeParse(result.result);
          if (!updates.success) {
            throw new TelegramPollingError("invalid_response", "Telegram updates response is invalid");
          }

          let nextOffset = offset;
          for (const update of updates.data) {
            await ingest(update, allowedUserIds);
            nextOffset = Math.max(nextOffset ?? 0, update.update_id + 1);
          }
          if (nextOffset !== undefined) {
            await redis.set(keys.offset, String(nextOffset));
            await redis.del(keys.legacyOffset);
          }
          failures = 0;
          if (updates.data.length) {
            logger.info({ receivedUpdates: updates.data.length }, "Persisted Telegram updates");
          }
        } catch (error) {
          if (isAbort(error, pollSignal)) break;
          if (error instanceof TelegramPollingError && error.code === "webhook_configured") {
            throw error;
          }
          failures += 1;
          const waitSeconds =
            error instanceof TelegramPollingError && error.retryAfterSeconds
              ? error.retryAfterSeconds
              : backoffDelay(failures) / 1_000;
          logger.warn(
            {
              errorCode: error instanceof TelegramPollingError ? error.code : "unknown",
              retryInSeconds: waitSeconds,
            },
            "Telegram polling failed; retrying",
          );
          await retryDelay(waitSeconds * 1_000, pollSignal);
        }
      }
    } catch (error) {
      if (error instanceof TelegramPollingError && error.code === "webhook_configured") {
        throw error;
      }
      if (!isAbort(error, pollSignal)) {
        logger.warn(
          { errorCode: error instanceof TelegramPollingError ? error.code : "unknown" },
          "Telegram polling session failed; will reconnect",
        );
        await retryDelay(backoffDelay(1), pollSignal);
      }
    } finally {
      clearInterval(heartbeat);
      await renewal;
      try {
        await redis.eval(releaseLockScript, 2, keys.lock, keys.legacyLock, owner);
      } catch {
        logger.warn("Unable to release Telegram polling lock; it will expire automatically");
      }
    }

    if (signal.aborted) return;
    if (lockLost) await retryDelay(lockRetryMs, signal);
  }
}

export const telegramPollerScripts = {
  acquireLockScript,
  renewLockScript,
  releaseLockScript,
};
