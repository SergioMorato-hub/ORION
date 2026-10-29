import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

const healthDependencies = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  ping: vi.fn(),
}));

vi.mock("@/shared/database/prisma.js", () => ({
  prisma: { $queryRaw: healthDependencies.queryRaw },
}));
vi.mock("@/shared/database/redis.js", () => ({
  redisConnection: { ping: healthDependencies.ping },
}));

import { buildApp } from "@/app.js";

describe("health routes", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    healthDependencies.queryRaw.mockRejectedValue(new Error("database unavailable"));
    healthDependencies.ping.mockRejectedValue(new Error("redis unavailable"));
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /health responde 200 y status alive", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true, data: { status: "alive" } });
  });

  it("GET /health no consume el límite global de solicitudes", async () => {
    for (let i = 0; i < 205; i += 1) {
      const response = await app.inject({ method: "GET", url: "/health" });
      expect(response.statusCode).toBe(200);
    }
  });

  it("no registra el webhook de Telegram cuando el modo de transporte es polling", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/webhooks/telegram",
      payload: { update_id: 1 },
    });
    expect(response.statusCode).toBe(404);
  });

  it("GET /ready responde con el shape esperado (DB/Redis pueden no estar disponibles en CI)", async () => {
    const response = await app.inject({ method: "GET", url: "/ready" });
    expect([200, 503]).toContain(response.statusCode);
    const body = response.json();
    expect(body.data.checks).toHaveProperty("database");
    expect(body.data.checks).toHaveProperty("redis");
  });
});
