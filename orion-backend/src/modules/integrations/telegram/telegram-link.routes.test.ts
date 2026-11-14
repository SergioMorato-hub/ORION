import { createHash } from "node:crypto";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  redisEval: vi.fn(),
  redisGet: vi.fn(),
  redisTtl: vi.fn(),
  findFirst: vi.fn(),
  deleteMany: vi.fn(),
}));
vi.mock("@/config/env.js", () => ({
  env: {
    JWT_ACCESS_SECRET: "test-access-secret-for-telegram-link-route",
    JWT_ACCESS_TTL: "15m",
    TELEGRAM_BOT_TOKEN: "test-bot-token",
    TELEGRAM_MODE: "polling",
  },
}));
vi.mock("@/shared/database/redis.js", () => ({
  redisConnection: { eval: mocks.redisEval, get: mocks.redisGet, ttl: mocks.redisTtl },
}));
vi.mock("@/shared/database/prisma.js", () => ({
  prisma: {
    externalAccount: { findFirst: mocks.findFirst, deleteMany: mocks.deleteMany },
  },
}));

import { signAccessToken } from "@/modules/auth/jwt.js";
import { telegramLinkRoutes } from "./telegram-link.routes.js";

function appFor() {
  const app = Fastify();
  return app.register(telegramLinkRoutes, { prefix: "/api/integrations/telegram" }).then(() => app);
}

function auth(userId: string) {
  return { authorization: `Bearer ${signAccessToken(userId)}` };
}

describe("Telegram account linking routes", () => {
  afterEach(() => vi.clearAllMocks());

  it("requires authentication to generate or view linking status", async () => {
    const app = await appFor();
    const generate = await app.inject({ method: "POST", url: "/api/integrations/telegram/connect" });
    const status = await app.inject({ method: "GET", url: "/api/integrations/telegram/status" });

    expect(generate.statusCode).toBe(401);
    expect(status.statusCode).toBe(401);
    expect(mocks.redisEval).not.toHaveBeenCalled();
    expect(mocks.findFirst).not.toHaveBeenCalled();
    await app.close();
  });

  it("generates an unpredictable code for the authenticated user and stores only its hash", async () => {
    mocks.redisEval.mockResolvedValue(1);
    const app = await appFor();
    const firstResponse = await app.inject({
      method: "POST",
      url: "/api/integrations/telegram/connect",
      headers: auth("user-7"),
    });
    const secondResponse = await app.inject({
      method: "POST",
      url: "/api/integrations/telegram/connect",
      headers: auth("user-7"),
    });
    const first = firstResponse.json().data;
    const result = secondResponse.json().data;
    const digest = createHash("sha256").update(result.code).digest("hex");

    expect(firstResponse.statusCode).toBe(200);
    expect(secondResponse.statusCode).toBe(200);
    expect(result.code).toHaveLength(43);
    expect(first.code).not.toBe(result.code);
    expect(result.command).toBe(`/start ${result.code}`);
    expect(result.expiresInSeconds).toBe(600);
    expect(result.expiresAt).toBeTruthy();
    expect(JSON.stringify(mocks.redisEval.mock.calls)).not.toContain(first.code);
    expect(JSON.stringify(mocks.redisEval.mock.calls)).not.toContain(result.code);
    expect(mocks.redisEval.mock.calls[1]?.[0]).toContain('redis.call("DEL", ARGV[4] .. previous)');
    expect(mocks.redisEval).toHaveBeenNthCalledWith(
      4,
      expect.any(String),
      4,
      "orion:telegram:link:active:user-7",
      `orion:telegram:link:${digest}`,
      "momentum:telegram:link:active:user-7",
      `momentum:telegram:link:${digest}`,
      "user-7",
      600,
      "orion:telegram:link:",
      "momentum:telegram:link:",
      digest,
    );
    await app.close();
  });

  it("rate-limits repeated code generation", async () => {
    let count = 0;
    mocks.redisEval.mockImplementation((script) => {
      if (script.includes("local count")) return ++count;
      return 1;
    });
    const app = await appFor();
    let lastResponse;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      lastResponse = await app.inject({
        method: "POST",
        url: "/api/integrations/telegram/connect",
        headers: auth("user-11"),
      });
    }

    expect(lastResponse?.statusCode).toBe(429);
    expect(mocks.redisEval.mock.calls.filter((call) => call[0].includes("local count"))).toHaveLength(6);
    expect(mocks.redisEval.mock.calls.filter((call) => call[1] === 4)).toHaveLength(5);
    await app.close();
  });

  it("scopes active code status to its authenticated owner and never returns its digest", async () => {
    mocks.findFirst.mockResolvedValue(null);
    mocks.redisGet.mockResolvedValue("internal-digest");
    mocks.redisTtl.mockResolvedValue(60);
    const app = await appFor();
    const response = await app.inject({
      method: "GET",
      url: "/api/integrations/telegram/status",
      headers: auth("user-8"),
    });
    const result = response.json().data;

    expect(response.statusCode).toBe(200);
    expect(result).toMatchObject({
      linked: false,
      username: null,
      configured: true,
      botUsername: "OrionPepperBot",
      botUrl: "https://t.me/OrionPepperBot",
    });
    expect(result.pendingCodeExpiresAt).toBeTruthy();
    expect(JSON.stringify(result)).not.toContain("internal-digest");
    expect(mocks.findFirst).toHaveBeenCalledWith({
      where: { userId: "user-8", provider: "telegram" },
      select: { metadata: true, createdAt: true },
    });
    expect(mocks.redisGet).toHaveBeenCalledWith("orion:telegram:link:active:user-8");
    await app.close();
  });

  it("returns the linked account username and deletes only the authenticated user's account", async () => {
    mocks.findFirst.mockResolvedValue({
      metadata: { username: "orion_user" },
      createdAt: new Date("2026-10-16T00:00:00.000Z"),
    });
    mocks.deleteMany.mockResolvedValue({ count: 1 });
    mocks.redisEval.mockResolvedValue(1);
    const app = await appFor();
    const status = await app.inject({
      method: "GET",
      url: "/api/integrations/telegram/status",
      headers: auth("user-9"),
    });
    const response = await app.inject({
      method: "DELETE",
      url: "/api/integrations/telegram/connection",
      headers: auth("user-9"),
    });

    expect(status.json().data).toMatchObject({ linked: true, username: "orion_user" });
    expect(response.statusCode).toBe(204);
    expect(mocks.deleteMany).toHaveBeenCalledWith({
      where: { userId: "user-9", provider: "telegram" },
    });
    expect(mocks.redisEval).toHaveBeenCalledWith(
      expect.any(String),
      2,
      "orion:telegram:link:active:user-9",
      "momentum:telegram:link:active:user-9",
      "orion:telegram:link:",
      "momentum:telegram:link:",
    );
    await app.close();
  });
});
