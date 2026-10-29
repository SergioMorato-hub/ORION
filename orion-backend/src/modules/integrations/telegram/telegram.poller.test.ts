import type { Redis } from "ioredis";
import { describe, expect, it, vi } from "vitest";
import { runTelegramLongPolling } from "./telegram.poller.js";
import type { TelegramUpdate } from "./telegram.schemas.js";

function apiResponse(result: unknown) {
  return new Response(JSON.stringify({ ok: true, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function memoryRedis(onLockAttempt?: () => void) {
  let lockOwner: string | undefined;
  let offset: string | null = null;
  const set = vi.fn(async (key: string, value: string) => {
    if (key.endsWith(":lock")) {
      onLockAttempt?.();
      if (lockOwner) return null;
      lockOwner = value;
      return "OK";
    }
    offset = value;
    return "OK";
  });
  return {
    redis: {
      set,
      get: vi.fn(async () => offset),
      eval: vi.fn(async (script: string, _keys: number, _key: string, owner: string) => {
        if (script.includes("PEXPIRE")) return lockOwner === owner ? 1 : 0;
        if (lockOwner !== owner) return 0;
        lockOwner = undefined;
        return 1;
      }),
    } as unknown as Redis,
    set,
    getOffset: () => offset,
  };
}

const update: TelegramUpdate = {
  update_id: 42,
  message: {
    message_id: 7,
    date: 1_760_000_000,
    text: "Añade una tarea",
    from: { id: 456 },
    chat: { id: 456, type: "private" },
  },
};

describe("Telegram long polling", () => {
  it("mantiene Telegram desactivado cuando no hay token configurado", async () => {
    const request = vi.fn();
    const memory = memoryRedis();

    await expect(
      runTelegramLongPolling(new AbortController().signal, {
        token: "",
        allowedUserIds: [],
        redis: memory.redis,
        request: request as typeof fetch,
      }),
    ).resolves.toBeUndefined();

    expect(request).not.toHaveBeenCalled();
    expect(memory.set).not.toHaveBeenCalled();
  });

  it("persiste cada update antes de avanzar offset y se detiene al abortar", async () => {
    const memory = memoryRedis();
    const controller = new AbortController();
    const ingest = vi.fn().mockResolvedValue(undefined);
    const request = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/getWebhookInfo")) return apiResponse({ url: "" });
      if (url.endsWith("/getUpdates")) {
        const body = JSON.parse(String(init?.body));
        expect(body).toEqual({ timeout: 25, allowed_updates: ["message"] });
        await ingest(update, ["456"]);
        controller.abort();
        return apiResponse([update]);
      }
      throw new Error("Unexpected Telegram endpoint");
    });

    await runTelegramLongPolling(controller.signal, {
      token: "token-for-tests",
      allowedUserIds: ["456"],
      redis: memory.redis,
      request: request as typeof fetch,
      ingest,
      lockRenewIntervalMs: 60_000,
    });

    expect(ingest).toHaveBeenCalledWith(update, ["456"]);
    expect(memory.getOffset()).toBe("43");
    expect(request.mock.calls.map(([url]) => url.split("/").at(-1))).toEqual([
      "getWebhookInfo",
      "getUpdates",
    ]);
    expect(request.mock.calls.some(([url]) => url.endsWith("/setWebhook"))).toBe(false);
  });

  it("no continúa si Telegram todavía tiene un webhook, ni lo elimina automáticamente", async () => {
    const memory = memoryRedis();
    const request = vi.fn().mockResolvedValue(apiResponse({ url: "https://old.example/webhook" }));

    await expect(
      runTelegramLongPolling(new AbortController().signal, {
        token: "token-for-tests",
        allowedUserIds: ["456"],
        redis: memory.redis,
        request: request as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: "webhook_configured" });

    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]?.[0]).toContain("/getWebhookInfo");
    expect(request.mock.calls.some(([url]) => url.endsWith("/deleteWebhook"))).toBe(false);
  });

  it("usa un lock renovable para impedir dos pollers del mismo bot", async () => {
    const firstController = new AbortController();
    const secondController = new AbortController();
    let lockAttempts = 0;
    const memory = memoryRedis(() => {
      lockAttempts += 1;
      if (lockAttempts === 2) secondController.abort();
    });
    let releaseWebhookInfo!: (response: Response) => void;
    let announceWebhookInfo!: () => void;
    const webhookInfoStarted = new Promise<void>((resolve) => {
      announceWebhookInfo = resolve;
    });
    const webhookInfoResponse = new Promise<Response>((resolve) => {
      releaseWebhookInfo = resolve;
    });
    const request = vi.fn(async (url: string) => {
      if (url.endsWith("/getWebhookInfo")) {
        announceWebhookInfo();
        return webhookInfoResponse;
      }
      firstController.abort();
      return apiResponse([]);
    });
    const options = {
      token: "token-for-tests",
      allowedUserIds: ["456"],
      redis: memory.redis,
      request: request as typeof fetch,
      retryDelay: async () => {},
      lockRenewIntervalMs: 60_000,
    };

    const first = runTelegramLongPolling(firstController.signal, options);
    await webhookInfoStarted;
    const second = runTelegramLongPolling(secondController.signal, options);
    await second;
    releaseWebhookInfo(apiResponse({ url: "" }));
    await first;

    expect(request.mock.calls.filter(([url]) => url.endsWith("/getWebhookInfo"))).toHaveLength(1);
    expect(request.mock.calls.filter(([url]) => url.endsWith("/getUpdates"))).toHaveLength(1);
    expect(memory.redis.eval).toHaveBeenCalled();
  });
});
